import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  ImagePlus,
  Plus,
  Printer,
  ScanLine,
  ShieldCheck,
  TestTube2,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import {
  createLabOrder,
  createRadiologyOrder,
  saveLabTest,
  updateLabOrderWorkflow,
  updateRadiologyOrder,
} from '../lib/healthcareService';
import { auth } from '../lib/firebase';
import { compressImageToDataUrl, formatMoney, isSafeMediaUrl } from '../lib/format';
import type {
  LabOrder,
  LabOrderStatus,
  LabTestDefinition,
  PatientRecord,
  RadiologyOrder,
  RadiologyStatus,
  Tenant,
} from '../types/erp';

interface LabRadiologyViewProps {
  tenant: Tenant;
  patients: PatientRecord[];
  labTests: LabTestDefinition[];
  labOrders: LabOrder[];
  radiologyOrders: RadiologyOrder[];
  initialMode?: 'laboratory' | 'radiology';
  canManageLab: boolean;
  canManageRadiology: boolean;
  canWrite: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type LabRadTab = 'lab_orders' | 'lab_catalogue' | 'radiology';

export const LabRadiologyView: React.FC<LabRadiologyViewProps> = ({
  tenant,
  patients,
  labTests,
  labOrders,
  radiologyOrders,
  initialMode = 'laboratory',
  canManageLab,
  canManageRadiology,
  canWrite,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [tab, setTab] = useState<LabRadTab>(initialMode === 'radiology' ? 'radiology' : 'lab_orders');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // New Lab Order Modal
  const [newLabModal, setNewLabModal] = useState(false);
  const [loPatientId, setLoPatientId] = useState('');
  const [loTestId, setLoTestId] = useState('');
  const [loCustomName, setLoCustomName] = useState('');
  const [loCustomSample, setLoCustomSample] = useState('Blood');
  const [loCustomPrice, setLoCustomPrice] = useState('15000');
  const [loPriority, setLoPriority] = useState<LabOrder['priority']>('routine');

  // Lab Result Entry Modal
  const [resultTarget, setResultTarget] = useState<LabOrder | null>(null);
  const [resValue, setResValue] = useState('');
  const [resInterp, setResInterp] = useState('');
  const [resCritical, setResCritical] = useState(false);
  const [resRejectReason, setResRejectReason] = useState('');

  // Lab Test Catalogue Form
  const [ltCode, setLtCode] = useState('');
  const [ltName, setLtName] = useState('');
  const [ltCategory, setLtCategory] = useState('Hematology');
  const [ltSample, setLtSample] = useState('EDTA Blood');
  const [ltRefRange, setLtRefRange] = useState('');
  const [ltUnit, setLtUnit] = useState('');
  const [ltTat, setLtTat] = useState('2');
  const [ltPrice, setLtPrice] = useState('15000');

  // Printable Lab Report
  const [printLab, setPrintLab] = useState<LabOrder | null>(null);

  // New Radiology Order Modal
  const [newRadModal, setNewRadModal] = useState(false);
  const [radPatientId, setRadPatientId] = useState('');
  const [radModality, setRadModality] = useState<RadiologyOrder['modality']>('X-Ray');
  const [radStudyName, setRadStudyName] = useState('');
  const [radIndication, setRadIndication] = useState('');
  const [radPrice, setRadPrice] = useState('45000');
  const [radScheduled, setRadScheduled] = useState('');

  // Radiology Reporting Modal
  const [radReportTarget, setRadReportTarget] = useState<RadiologyOrder | null>(null);
  const [radFindings, setRadFindings] = useState('');
  const [radImpression, setRadImpression] = useState('');
  const [radAttachment, setRadAttachment] = useState('');

  // Printable Radiology Report
  const [printRad, setPrintRad] = useState<RadiologyOrder | null>(null);

  const patientMap = useMemo(() => {
    const m: Record<string, PatientRecord> = {};
    for (const p of patients) m[p.id] = p;
    return m;
  }, [patients]);

  const pendingLabCount = labOrders.filter((o) => o.status !== 'verified' && o.status !== 'rejected').length;
  const criticalLabCount = labOrders.filter((o) => o.isCriticalResult).length;
  const pendingRadCount = radiologyOrders.filter((o) => o.status !== 'verified' && o.status !== 'cancelled').length;

  const actor = () => auth.currentUser?.displayName || auth.currentUser?.email || 'Diagnostics Staff';
  const actorUid = () => auth.currentUser?.uid || '';

  const handleCreateLabOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageLab) return;
    const pat = patientMap[loPatientId];
    if (!pat) return;
    const test = labTests.find((t) => t.id === loTestId);
    if (!test && !loCustomName.trim()) {
      setFeedback({ type: 'err', text: 'Select a test from the catalogue or enter a custom test name.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const order = await createLabOrder(
        tenant.id,
        {
          patient: pat,
          test,
          customTestName: loCustomName.trim(),
          customSampleType: loCustomSample.trim(),
          customPrice: Math.max(0, Number(loCustomPrice) || 0),
          priority: loPriority,
        },
        labOrders.length
      );
      setNewLabModal(false);
      setLoTestId('');
      setLoCustomName('');
      setFeedback({ type: 'ok', text: `Created Lab Order ${order.orderNumber} (${order.testName}).` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create lab order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceLabStatus = async (order: LabOrder, nextStatus: LabOrderStatus) => {
    if (!canWrite || !canManageLab) return;
    setBusy(true);
    setFeedback(null);
    try {
      const patch: Parameters<typeof updateLabOrderWorkflow>[2] = { status: nextStatus };
      if (nextStatus === 'sample_collected') {
        patch.sampleCollectedBy = actor();
        patch.sampleCollectedAtIso = new Date().toISOString();
      } else if (nextStatus === 'verified') {
        patch.verifiedByUid = actorUid();
        patch.verifiedByName = actor();
        patch.verifiedAtIso = new Date().toISOString();
      }
      await updateLabOrderWorkflow(tenant.id, order.id, patch);
      setFeedback({ type: 'ok', text: `Lab Order ${order.orderNumber} updated to ${nextStatus.replace('_', ' ')}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitLabResult = async (mode: 'enter' | 'verify' | 'reject') => {
    if (!resultTarget || !canWrite || !canManageLab) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = new Date().toISOString();
      if (mode === 'reject') {
        if (!resRejectReason.trim()) {
          setFeedback({ type: 'err', text: 'Provide a sample rejection reason.' });
          setBusy(false);
          return;
        }
        await updateLabOrderWorkflow(tenant.id, resultTarget.id, {
          status: 'rejected',
          rejectionReason: resRejectReason.trim(),
        });
        setFeedback({ type: 'ok', text: `Sample rejected for ${resultTarget.orderNumber}.` });
      } else {
        if (!resValue.trim()) {
          setFeedback({ type: 'err', text: 'Result value is required.' });
          setBusy(false);
          return;
        }
        await updateLabOrderWorkflow(tenant.id, resultTarget.id, {
          status: mode === 'verify' ? 'verified' : 'results_entered',
          resultValue: resValue.trim(),
          resultInterpretation: resInterp.trim(),
          isCriticalResult: resCritical,
          enteredByUid: resultTarget.enteredByUid || actorUid(),
          enteredByName: resultTarget.enteredByName || actor(),
          enteredAtIso: resultTarget.enteredAtIso || now,
          ...(mode === 'verify'
            ? { verifiedByUid: actorUid(), verifiedByName: actor(), verifiedAtIso: now }
            : {}),
        });
        setFeedback({
          type: 'ok',
          text:
            mode === 'verify'
              ? `Verified & released lab report ${resultTarget.orderNumber}.`
              : `Entered lab results for ${resultTarget.orderNumber} (pending verification).`,
        });
      }
      setResultTarget(null);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update lab order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLabTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageLab || !ltCode.trim() || !ltName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveLabTest(tenant.id, {
        code: ltCode.trim().toUpperCase(),
        name: ltName.trim(),
        category: ltCategory.trim() || 'General Lab',
        sampleType: ltSample.trim() || 'Blood',
        referenceRange: ltRefRange.trim(),
        unit: ltUnit.trim(),
        turnaroundHours: Math.max(1, Number(ltTat) || 2),
        price: Math.max(0, Number(ltPrice) || 0),
        preparationInstructions: '',
        isActive: true,
      });
      setLtCode('');
      setLtName('');
      setLtRefRange('');
      setLtUnit('');
      setFeedback({ type: 'ok', text: `Added lab test "${ltName.trim()}" to catalogue.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save lab test.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRadOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageRadiology) return;
    const pat = patientMap[radPatientId];
    if (!pat || !radStudyName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const order = await createRadiologyOrder(
        tenant.id,
        {
          patient: pat,
          modality: radModality,
          studyName: radStudyName.trim(),
          clinicalIndication: radIndication.trim() || 'Diagnostic imaging',
          price: Math.max(0, Number(radPrice) || 0),
          scheduledFor: radScheduled,
        },
        radiologyOrders.length
      );
      setNewRadModal(false);
      setRadStudyName('');
      setRadIndication('');
      setRadScheduled('');
      setFeedback({ type: 'ok', text: `Imaging request ${order.orderNumber} created.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create imaging order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRadAttachmentPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 900, 0.78);
      setRadAttachment(dataUrl);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to process image attachment.' });
    }
  };

  const handleSaveRadReport = async (verifyNow: boolean) => {
    if (!radReportTarget || !canWrite || !canManageRadiology) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = new Date().toISOString();
      await updateRadiologyOrder(tenant.id, radReportTarget.id, {
        status: (verifyNow ? 'verified' : 'reported') as RadiologyStatus,
        findings: radFindings.trim(),
        impression: radImpression.trim(),
        attachmentUrl: radAttachment,
        reportedByUid: radReportTarget.reportedByUid || actorUid(),
        reportedByName: radReportTarget.reportedByName || actor(),
        ...(verifyNow ? { verifiedByUid: actorUid(), verifiedByName: actor(), verifiedAtIso: now } : {}),
      });
      setRadReportTarget(null);
      setFeedback({
        type: 'ok',
        text: verifyNow
          ? `Radiology report ${radReportTarget.orderNumber} verified & released.`
          : `Radiology findings saved for ${radReportTarget.orderNumber}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save radiology report.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="DIAGNOSTICS · LABORATORY & RADIOLOGY"
        title="Laboratory & Diagnostic Imaging"
        subtitle="10-step laboratory workflow from sample collection to verified printable report, plus X-Ray, Ultrasound, CT, MRI, ECG, and Dental imaging."
        icon={<FlaskConical className="w-4 h-4 text-white" />}
        actions={
          <>
            {canWrite && canManageLab && (
              <button
                type="button"
                onClick={() => {
                  setLoPatientId(patients[0]?.id || '');
                  setNewLabModal(true);
                }}
                className="erp-btn-hero-primary"
              >
                <Plus className="w-4 h-4" /> New Lab Order
              </button>
            )}
            {canWrite && canManageRadiology && (
              <button
                type="button"
                onClick={() => {
                  setRadPatientId(patients[0]?.id || '');
                  setNewRadModal(true);
                }}
                className="erp-btn-hero-secondary"
              >
                <ScanLine className="w-4 h-4" /> New Imaging Request
              </button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="PENDING LAB ORDERS"
          value={pendingLabCount.toLocaleString()}
          sub={`${labOrders.length} total lab requests`}
          icon={<FlaskConical className="w-5 h-5" />}
        />
        <ErpStatCard
          label="CRITICAL LAB FLAGS"
          value={criticalLabCount.toLocaleString()}
          sub="Require immediate clinician review"
          icon={<AlertTriangle className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="LAB TEST CATALOGUE"
          value={labTests.length.toLocaleString()}
          sub="Configured tests & ref ranges"
          icon={<TestTube2 className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="PENDING IMAGING"
          value={pendingRadCount.toLocaleString()}
          sub={`${radiologyOrders.length} total radiology studies`}
          icon={<ScanLine className="w-5 h-5" />}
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

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['lab_orders', `Laboratory Orders (${labOrders.length})`],
            ['lab_catalogue', `Lab Test Catalogue (${labTests.length})`],
            ['radiology', `Radiology & Imaging (${radiologyOrders.length})`],
          ] as Array<[LabRadTab, string]>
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

      {/* TAB 1: LABORATORY ORDERS */}
      {tab === 'lab_orders' && (
        <div className="erp-card p-5 space-y-4">
          {labOrders.length === 0 ? (
            <ErpEmptyState
              icon={<FlaskConical className="w-6 h-6" />}
              title="No laboratory orders yet"
              description="Orders placed by doctors during consultation or directly at the lab counter appear here for sample collection, processing, and verification."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                    <th className="py-2.5 px-3">Order #</th>
                    <th className="py-2.5 px-3">Patient</th>
                    <th className="py-2.5 px-3">Test &amp; Sample</th>
                    <th className="py-2.5 px-3">Result &amp; Reference</th>
                    <th className="py-2.5 px-3">Workflow Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {labOrders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3">
                        <div className="font-mono font-bold text-[#132B67] dark:text-sky-300">{o.orderNumber}</div>
                        <div className="text-[10px] uppercase font-bold text-slate-500">{o.priority}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{o.patientName}</div>
                        <div className="text-[11px] text-slate-500">{o.patientNumber}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold">{o.testName}</div>
                        <div className="text-[11px] text-slate-500">
                          {o.sampleType} · {formatMoney(o.price, cur)}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {o.resultValue ? (
                          <div>
                            <span className={`font-mono font-bold ${o.isCriticalResult ? 'text-rose-600' : 'text-slate-900 dark:text-white'}`}>
                              {o.resultValue} {o.unit}
                            </span>
                            {o.isCriticalResult && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                                CRITICAL
                              </span>
                            )}
                            <div className="text-[11px] text-slate-500">Ref: {o.referenceRange || '—'}</div>
                          </div>
                        ) : o.rejectionReason ? (
                          <span className="text-rose-600 font-medium">Rejected: {o.rejectionReason}</span>
                        ) : (
                          <span className="text-slate-400">Pending analysis</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold capitalize ${
                            o.status === 'verified'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : o.status === 'rejected'
                                ? 'bg-rose-100 text-rose-800'
                                : o.status === 'results_entered'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {o.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {canWrite && canManageLab && o.status === 'requested' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleAdvanceLabStatus(o, 'sample_collected')}
                              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold"
                            >
                              Collect Sample
                            </button>
                          )}
                          {canWrite && canManageLab && o.status === 'sample_collected' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleAdvanceLabStatus(o, 'in_progress')}
                              className="px-2.5 py-1 rounded-lg bg-sky-600 text-white text-[11px] font-semibold"
                            >
                              Start Run
                            </button>
                          )}
                          {canWrite && canManageLab && (o.status === 'in_progress' || o.status === 'sample_collected' || o.status === 'results_entered') && (
                            <button
                              type="button"
                              onClick={() => {
                                setResultTarget(o);
                                setResValue(o.resultValue || '');
                                setResInterp(o.resultInterpretation || '');
                                setResCritical(Boolean(o.isCriticalResult));
                                setResRejectReason('');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#132B67] text-white text-[11px] font-semibold"
                            >
                              {o.status === 'results_entered' ? 'Verify Result' : 'Enter Result'}
                            </button>
                          )}
                          {o.status === 'verified' && (
                            <button
                              type="button"
                              onClick={() => setPrintLab(o)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Printer className="w-3 h-3" /> Report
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

      {/* TAB 2: LAB TEST CATALOGUE */}
      {tab === 'lab_catalogue' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveLabTest} className="lg:col-span-5 erp-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Add Lab Test Definition</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Test Code *</label>
                <input
                  type="text"
                  required
                  value={ltCode}
                  onChange={(e) => setLtCode(e.target.value)}
                  placeholder="e.g. CBC / MRDT"
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Category</label>
                <input
                  type="text"
                  value={ltCategory}
                  onChange={(e) => setLtCategory(e.target.value)}
                  placeholder="Hematology / Parasitology"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Test Name *</label>
              <input
                type="text"
                required
                value={ltName}
                onChange={(e) => setLtName(e.target.value)}
                placeholder="e.g. Full Blood Picture (FBP / CBC)"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Sample Type</label>
                <input
                  type="text"
                  value={ltSample}
                  onChange={(e) => setLtSample(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Unit</label>
                <input
                  type="text"
                  value={ltUnit}
                  onChange={(e) => setLtUnit(e.target.value)}
                  placeholder="e.g. g/dL, mmol/L"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Reference Range</label>
                <input
                  type="text"
                  value={ltRefRange}
                  onChange={(e) => setLtRefRange(e.target.value)}
                  placeholder="e.g. 12.0 - 16.0"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Price ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={ltPrice}
                  onChange={(e) => setLtPrice(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Turnaround Time (Hours)</label>
              <input
                type="number"
                min={1}
                value={ltTat}
                onChange={(e) => setLtTat(e.target.value)}
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !canWrite || !canManageLab}
              className="w-full py-2.5 rounded-xl bg-[#132B67] text-white font-bold disabled:opacity-50"
            >
              Save to Lab Catalogue
            </button>
          </form>

          <div className="lg:col-span-7 erp-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Configured Tests ({labTests.length})</h3>
            {labTests.length === 0 ? (
              <ErpEmptyState
                icon={<TestTube2 className="w-6 h-6" />}
                title="No lab tests configured"
                description="Add standard tests (CBC, Malaria RDT, Urinalysis, HbA1c, Hormone Panels) so doctors can order them in one click."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                      <th className="py-2 px-2">Code</th>
                      <th className="py-2 px-2">Test Name</th>
                      <th className="py-2 px-2">Sample</th>
                      <th className="py-2 px-2">Ref Range</th>
                      <th className="py-2 px-2 text-right">Fee</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {labTests.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2.5 px-2 font-mono font-bold text-[#132B67] dark:text-sky-300">{t.code}</td>
                        <td className="py-2.5 px-2 font-semibold">{t.name}</td>
                        <td className="py-2.5 px-2 text-slate-500">{t.sampleType}</td>
                        <td className="py-2.5 px-2 font-mono text-[11px] text-slate-500">
                          {t.referenceRange || '—'} {t.unit}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold">{formatMoney(t.price, cur)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: RADIOLOGY & IMAGING */}
      {tab === 'radiology' && (
        <div className="erp-card p-5 space-y-4">
          {radiologyOrders.length === 0 ? (
            <ErpEmptyState
              icon={<ScanLine className="w-6 h-6" />}
              title="No radiology or imaging orders yet"
              description="Manage X-Ray, Ultrasound, Dental X-Ray, CT, MRI, and ECG studies with imaging uploads and radiologist sign-off."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                    <th className="py-2.5 px-3">Order #</th>
                    <th className="py-2.5 px-3">Patient</th>
                    <th className="py-2.5 px-3">Modality &amp; Study</th>
                    <th className="py-2.5 px-3">Impression</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {radiologyOrders.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3 font-mono font-bold text-[#132B67] dark:text-sky-300">{r.orderNumber}</td>
                      <td className="py-3 px-3">
                        <div className="font-semibold">{r.patientName}</div>
                        <div className="text-[11px] text-slate-500">{r.patientNumber}</div>
                      </td>
                      <td className="py-3 px-3">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold uppercase mr-1.5">
                          {r.modality.replace('_', ' ')}
                        </span>
                        <span className="font-semibold">{r.studyName}</span>
                        <div className="text-[11px] text-slate-500">{r.clinicalIndication}</div>
                      </td>
                      <td className="py-3 px-3 max-w-xs truncate text-slate-600 dark:text-slate-300">
                        {r.impression || r.findings || <span className="text-slate-400">Pending report</span>}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold capitalize ${
                            r.status === 'verified'
                              ? 'bg-emerald-100 text-emerald-800'
                              : r.status === 'reported'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {r.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {canWrite && canManageRadiology && r.status !== 'verified' && (
                            <button
                              type="button"
                              onClick={() => {
                                setRadReportTarget(r);
                                setRadFindings(r.findings || '');
                                setRadImpression(r.impression || '');
                                setRadAttachment(r.attachmentUrl || '');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#132B67] text-white text-[11px] font-semibold"
                            >
                              Report / Verify
                            </button>
                          )}
                          {(r.status === 'verified' || r.status === 'reported') && (
                            <button
                              type="button"
                              onClick={() => setPrintRad(r)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Printer className="w-3 h-3" /> Report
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

      {/* MODAL: NEW LAB ORDER */}
      {newLabModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleCreateLabOrder} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">New Laboratory Order</h3>
              <button type="button" onClick={() => setNewLabModal(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Patient *</label>
              <select
                required
                value={loPatientId}
                onChange={(e) => setLoPatientId(e.target.value)}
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
              <label className="block font-semibold mb-1">Catalogue Test</label>
              <select
                value={loTestId}
                onChange={(e) => setLoTestId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="">-- Or enter custom test below --</option>
                {labTests.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} · {t.name} ({formatMoney(t.price, cur)})
                  </option>
                ))}
              </select>
            </div>
            {!loTestId && (
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="block font-semibold mb-1">Custom Test Name</label>
                  <input
                    type="text"
                    value={loCustomName}
                    onChange={(e) => setLoCustomName(e.target.value)}
                    placeholder="e.g. Malaria RDT / Urinalysis"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Sample Type</label>
                  <input
                    type="text"
                    value={loCustomSample}
                    onChange={(e) => setLoCustomSample(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Fee ({cur})</label>
                  <input
                    type="number"
                    min={0}
                    value={loCustomPrice}
                    onChange={(e) => setLoCustomPrice(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">Priority</label>
              <select
                value={loPriority}
                onChange={(e) => setLoPriority(e.target.value as LabOrder['priority'])}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="routine">Routine</option>
                <option value="urgent">Urgent</option>
                <option value="stat">STAT</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewLabModal(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                Create Order
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: LAB RESULT ENTRY & VERIFICATION */}
      {resultTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                Lab Result · {resultTarget.orderNumber} ({resultTarget.testName})
              </h3>
              <button type="button" onClick={() => setResultTarget(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <strong>Patient:</strong> {resultTarget.patientName} ({resultTarget.patientNumber}) ·{' '}
              <strong>Ref:</strong> {resultTarget.referenceRange || '—'} {resultTarget.unit}
            </div>
            <div>
              <label className="block font-semibold mb-1">Result Value *</label>
              <input
                type="text"
                value={resValue}
                onChange={(e) => setResValue(e.target.value)}
                placeholder="e.g. 13.4 or Positive / Negative"
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Scientist Comment / Interpretation</label>
              <textarea
                rows={2}
                value={resInterp}
                onChange={(e) => setResInterp(e.target.value)}
                placeholder="Normal range / reactive / repeat recommended..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <label className="flex items-center gap-2 font-semibold text-rose-700 dark:text-rose-300 cursor-pointer">
              <input
                type="checkbox"
                checked={resCritical}
                onChange={(e) => setResCritical(e.target.checked)}
                className="rounded border-rose-300"
              />
              Flag as CRITICAL result (requires immediate clinician notification)
            </label>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="block font-semibold mb-1 text-slate-500">Or Reject Sample (Reason)</label>
              <input
                type="text"
                value={resRejectReason}
                onChange={(e) => setResRejectReason(e.target.value)}
                placeholder="e.g. Hemolyzed specimen / unlabeled container"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSubmitLabResult('reject')}
                className="px-3.5 py-2 rounded-xl border border-rose-300 text-rose-700 font-semibold"
              >
                Reject Sample
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSubmitLabResult('enter')}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
              >
                Save Unverified
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSubmitLabResult('verify')}
                className="px-5 py-2 rounded-xl bg-emerald-600 text-white font-bold inline-flex items-center gap-1"
              >
                <ShieldCheck className="w-3.5 h-3.5" /> Verify &amp; Release Report
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: NEW RADIOLOGY ORDER */}
      {newRadModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleCreateRadOrder} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">New Radiology / Imaging Request</h3>
              <button type="button" onClick={() => setNewRadModal(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Patient *</label>
              <select
                required
                value={radPatientId}
                onChange={(e) => setRadPatientId(e.target.value)}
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
                <label className="block font-semibold mb-1">Modality</label>
                <select
                  value={radModality}
                  onChange={(e) => setRadModality(e.target.value as RadiologyOrder['modality'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="X-Ray">X-Ray</option>
                  <option value="Ultrasound">Ultrasound</option>
                  <option value="Dental X-Ray">Dental X-Ray</option>
                  <option value="CT Scan">CT Scan</option>
                  <option value="MRI">MRI</option>
                  <option value="ECG">ECG</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Fee ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={radPrice}
                  onChange={(e) => setRadPrice(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Study Name *</label>
              <input
                type="text"
                required
                value={radStudyName}
                onChange={(e) => setRadStudyName(e.target.value)}
                placeholder="e.g. Panoramic Dental OPG / Obstetric Ultrasound"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Clinical Indication</label>
              <input
                type="text"
                value={radIndication}
                onChange={(e) => setRadIndication(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Scheduled Date / Slot</label>
              <input
                type="datetime-local"
                value={radScheduled}
                onChange={(e) => setRadScheduled(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewRadModal(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                Create Request
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: RADIOLOGY REPORT & UPLOAD */}
      {radReportTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                Imaging Report · {radReportTarget.orderNumber} ({radReportTarget.studyName})
              </h3>
              <button type="button" onClick={() => setRadReportTarget(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Findings</label>
              <textarea
                rows={3}
                value={radFindings}
                onChange={(e) => setRadFindings(e.target.value)}
                placeholder="Detailed radiographic/sonographic findings..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Impression / Conclusion *</label>
              <textarea
                rows={2}
                value={radImpression}
                onChange={(e) => setRadImpression(e.target.value)}
                placeholder="Radiologist summary impression..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Attach Imaging Snapshot (Compressed)</label>
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <ImagePlus className="w-4 h-4 text-slate-500" />
                <span>{radAttachment ? 'Replace attached image' : 'Upload image (JPG/PNG)'}</span>
                <input type="file" accept="image/*" onChange={handleRadAttachmentPick} className="hidden" />
              </label>
              {radAttachment && isSafeMediaUrl(radAttachment) && (
                <img src={radAttachment} alt="Imaging attachment" className="mt-2 max-h-44 rounded-xl border border-slate-200 object-contain" />
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveRadReport(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Save Draft Report
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveRadReport(true)}
                className="px-5 py-2 rounded-xl bg-emerald-600 text-white font-bold"
              >
                Verify &amp; Release Report
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE LAB REPORT */}
      {printLab && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[#132B67]">VERIFIED LABORATORY REPORT</div>
                <div className="text-base font-bold">{tenant.name}</div>
                <div className="text-[11px] text-slate-500">{tenant.address} · {tenant.phone}</div>
              </div>
              <button type="button" onClick={() => setPrintLab(null)} className="print:hidden">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl">
              <div><strong>Order #:</strong> {printLab.orderNumber}</div>
              <div><strong>Patient:</strong> {printLab.patientName} ({printLab.patientNumber})</div>
              <div><strong>Sample:</strong> {printLab.sampleType}</div>
              <div><strong>Verified At:</strong> {printLab.verifiedAtIso?.slice(0, 16).replace('T', ' ')}</div>
            </div>
            <table className="w-full text-left border border-slate-200">
              <thead>
                <tr className="bg-slate-100 text-[11px]">
                  <th className="p-2">Test</th>
                  <th className="p-2">Result</th>
                  <th className="p-2">Reference Range</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-2 font-semibold">{printLab.testName}</td>
                  <td className={`p-2 font-mono font-bold ${printLab.isCriticalResult ? 'text-rose-700' : ''}`}>
                    {printLab.resultValue} {printLab.unit} {printLab.isCriticalResult ? '(CRITICAL)' : ''}
                  </td>
                  <td className="p-2 font-mono">{printLab.referenceRange || '—'}</td>
                </tr>
              </tbody>
            </table>
            {printLab.resultInterpretation && (
              <div><strong>Comment:</strong> {printLab.resultInterpretation}</div>
            )}
            <div className="text-[11px] text-slate-500 border-t border-slate-200 pt-2">
              Verified &amp; signed by: <strong>{printLab.verifiedByName || 'Laboratory Scientist'}</strong>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button type="button" onClick={() => setPrintLab(null)} className="px-4 py-2 rounded-xl border border-slate-200">
                Close
              </button>
              <button type="button" onClick={() => window.print()} className="px-4 py-2 rounded-xl bg-[#132B67] text-white font-bold inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Print Lab Report
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE RADIOLOGY REPORT */}
      {printRad && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[#132B67]">DIAGNOSTIC IMAGING REPORT</div>
                <div className="text-base font-bold">{tenant.name}</div>
              </div>
              <button type="button" onClick={() => setPrintRad(null)} className="print:hidden">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl">
              <div><strong>Order #:</strong> {printRad.orderNumber}</div>
              <div><strong>Patient:</strong> {printRad.patientName} ({printRad.patientNumber})</div>
              <div><strong>Modality:</strong> {printRad.modality.toUpperCase()}</div>
              <div><strong>Study:</strong> {printRad.studyName}</div>
            </div>
            {printRad.attachmentUrl && isSafeMediaUrl(printRad.attachmentUrl) && (
              <img src={printRad.attachmentUrl} alt={printRad.studyName} className="w-full max-h-64 object-contain rounded-xl border border-slate-200" />
            )}
            <div><strong>Clinical Indication:</strong> {printRad.clinicalIndication}</div>
            <div><strong>Findings:</strong> {printRad.findings || '—'}</div>
            <div><strong>Impression:</strong> {printRad.impression || '—'}</div>
            <div className="text-[11px] text-slate-500 border-t border-slate-200 pt-2">
              Verified by: <strong>{printRad.verifiedByName || printRad.reportedByName}</strong>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button type="button" onClick={() => setPrintRad(null)} className="px-4 py-2 rounded-xl border border-slate-200">
                Close
              </button>
              <button type="button" onClick={() => window.print()} className="px-4 py-2 rounded-xl bg-[#132B67] text-white font-bold inline-flex items-center gap-1">
                <Printer className="w-3.5 h-3.5" /> Print Report
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
