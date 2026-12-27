import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  Calculator,
  CheckCircle2,
  FileCheck2,
  Info,
  Plus,
  Printer,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import {
  createInsuranceClaim,
  deleteMedicalService,
  saveInsuranceProvider,
  saveMedicalService,
  updateInsuranceClaimStatus,
} from '../lib/healthcareService';
import { calculateInsuranceBillSplit } from '../lib/healthcareEngines';
import { formatMoney, todayIsoDate } from '../lib/format';
import type {
  InsuranceClaim,
  InsuranceClaimStatus,
  InsuranceProvider,
  MedicalServiceItem,
  PatientRecord,
  Tenant,
} from '../types/erp';

interface InsuranceCatalogueViewProps {
  tenant: Tenant;
  patients: PatientRecord[];
  insurers: InsuranceProvider[];
  claims: InsuranceClaim[];
  medicalServices: MedicalServiceItem[];
  initialTab?: 'claims' | 'insurers' | 'catalogue';
  canManageInsurance: boolean;
  canManageCatalogue: boolean;
  canWrite: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type InsTab = 'claims' | 'insurers' | 'catalogue';

export const InsuranceCatalogueView: React.FC<InsuranceCatalogueViewProps> = ({
  tenant,
  patients,
  insurers,
  claims,
  medicalServices,
  initialTab = 'claims',
  canManageInsurance,
  canManageCatalogue,
  canWrite,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [tab, setTab] = useState<InsTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Insurer Form
  const [insName, setInsName] = useState('');
  const [insScheme, setInsScheme] = useState<InsuranceProvider['schemeType']>('nhif');
  const [insCovPct, setInsCovPct] = useState('80');
  const [insAnnualLimit, setInsAnnualLimit] = useState('5000000');
  const [insPreAuth, setInsPreAuth] = useState(true);
  const [insPhone, setInsPhone] = useState('');
  const [insEmail, setInsEmail] = useState('');
  const [insNotes, setInsNotes] = useState('');

  // New Claim + Live 7-Part Split Calculator
  const [clmPatientId, setClmPatientId] = useState('');
  const [clmInsurerId, setClmInsurerId] = useState('');
  const [clmMemberNo, setClmMemberNo] = useState('');
  const [clmMemberType, setClmMemberType] = useState<'principal' | 'dependant'>('principal');
  const [clmVerifyStatus, setClmVerifyStatus] = useState<InsuranceClaim['verificationStatus']>('verified');
  const [clmDept, setClmDept] = useState('Outpatient');
  const [clmSummary, setClmSummary] = useState('');
  const [clmTotalCost, setClmTotalCost] = useState('120000');
  const [clmNonCovered, setClmNonCovered] = useState('0');
  const [clmCoveragePct, setClmCoveragePct] = useState('80');
  const [clmPatientPaid, setClmPatientPaid] = useState('0');
  const [clmNotes, setClmNotes] = useState('');

  // Claim Status / Reconciliation Update Modal
  const [editClaim, setEditClaim] = useState<InsuranceClaim | null>(null);
  const [ecStatus, setEcStatus] = useState<InsuranceClaimStatus>('submitted');
  const [ecApproved, setEcApproved] = useState('0');
  const [ecInsPaid, setEcInsPaid] = useState('0');
  const [ecRef, setEcRef] = useState('');
  const [ecRejectReason, setEcRejectReason] = useState('');

  // Printable Claim Summary
  const [printClaim, setPrintClaim] = useState<InsuranceClaim | null>(null);

  // Medical Service Catalogue Form
  const [svcCode, setSvcCode] = useState('');
  const [svcName, setSvcName] = useState('');
  const [svcDept, setSvcDept] = useState<MedicalServiceItem['department']>('Consultation');
  const [svcCashPrice, setSvcCashPrice] = useState('25000');
  const [svcInsPrice, setSvcInsPrice] = useState('20000');
  const [svcCovered, setSvcCovered] = useState(true);
  const [svcDesc, setSvcDesc] = useState('');

  const patientMap = useMemo(() => {
    const m: Record<string, PatientRecord> = {};
    for (const p of patients) m[p.id] = p;
    return m;
  }, [patients]);

  const liveSplit = useMemo(
    () =>
      calculateInsuranceBillSplit({
        totalServiceCost: Math.max(0, Number(clmTotalCost) || 0),
        nonCoveredCharges: Math.max(0, Number(clmNonCovered) || 0),
        coveragePercent: Math.min(100, Math.max(0, Number(clmCoveragePct) || 0)),
        verificationStatus: clmVerifyStatus,
        amountPaidByPatient: Math.max(0, Number(clmPatientPaid) || 0),
        amountPaidByInsurer: 0,
      }),
    [clmTotalCost, clmNonCovered, clmCoveragePct, clmVerifyStatus, clmPatientPaid]
  );

  const totalClaimed = claims.reduce((s, c) => s + (c.amountClaimedFromInsurer || 0), 0);
  const totalInsurerPaid = claims.reduce((s, c) => s + (c.amountPaidByInsurer || 0), 0);
  const totalOutstanding = claims.reduce((s, c) => s + (c.outstandingInsurerBalance || 0), 0);

  const handleSaveInsurer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageInsurance || !insName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const cov = Math.min(100, Math.max(0, Number(insCovPct) || 0));
      await saveInsuranceProvider(tenant.id, {
        name: insName.trim(),
        schemeType: insScheme,
        defaultCoveragePercent: cov,
        defaultCopayPercent: Math.max(0, 100 - cov),
        annualLimit: Math.max(0, Number(insAnnualLimit) || 0),
        excludedCategories: [],
        requiresPreAuth: insPreAuth,
        contactPhone: insPhone.trim(),
        contactEmail: insEmail.trim(),
        notes: insNotes.trim(),
        isActive: true,
      });
      setInsName('');
      setInsPhone('');
      setInsEmail('');
      setInsNotes('');
      setFeedback({ type: 'ok', text: `Saved insurer "${insName.trim()}".` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save insurer.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageInsurance) return;
    const pat = patientMap[clmPatientId];
    const ins = insurers.find((i) => i.id === clmInsurerId);
    if (!pat || !ins) {
      setFeedback({ type: 'err', text: 'Select both a patient and a configured insurer.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const created = await createInsuranceClaim(
        tenant.id,
        {
          insurerId: ins.id,
          insurerName: ins.name,
          patient: pat,
          membershipNumber: clmMemberNo.trim() || pat.insuranceMembershipNo || 'UNSPECIFIED',
          memberType: clmMemberType,
          verificationStatus: clmVerifyStatus,
          serviceDate: todayIsoDate(),
          department: clmDept,
          servicesSummary: clmSummary.trim() || 'Clinical services',
          totalServiceCost: Math.max(0, Number(clmTotalCost) || 0),
          nonCoveredCharges: Math.max(0, Number(clmNonCovered) || 0),
          coveragePercent: Math.min(100, Math.max(0, Number(clmCoveragePct) || 0)),
          amountPaidByPatient: Math.max(0, Number(clmPatientPaid) || 0),
          notes: clmNotes.trim(),
        },
        claims.length
      );
      setClmSummary('');
      setClmNotes('');
      setFeedback({
        type: 'ok',
        text: `Created claim ${created.claimNumber} (${formatMoney(created.amountClaimedFromInsurer, cur)} claimed from ${ins.name}).`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create insurance claim.' });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editClaim || !canWrite || !canManageInsurance) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateInsuranceClaimStatus(tenant.id, editClaim, {
        status: ecStatus,
        approvedAmount: Math.max(0, Number(ecApproved) || 0),
        amountPaidByInsurer: Math.max(0, Number(ecInsPaid) || 0),
        submissionReference: ecRef.trim(),
        rejectionReason: ecRejectReason.trim(),
      });
      setEditClaim(null);
      setFeedback({ type: 'ok', text: `Updated claim ${editClaim.claimNumber} to ${ecStatus.replace('_', ' ')}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update claim.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageCatalogue || !svcCode.trim() || !svcName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveMedicalService(tenant.id, {
        code: svcCode.trim().toUpperCase(),
        name: svcName.trim(),
        department: svcDept,
        cashPrice: Math.max(0, Number(svcCashPrice) || 0),
        insuranceTariffPrice: Math.max(0, Number(svcInsPrice) || 0),
        isInsuranceCovered: svcCovered,
        description: svcDesc.trim(),
        isActive: true,
      });
      setSvcCode('');
      setSvcName('');
      setSvcDesc('');
      setFeedback({ type: 'ok', text: `Saved medical service "${svcName.trim()}". Existing historical invoices remain unchanged.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save medical service.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="INSURANCE BILLING (NHIF / PRIVATE) & MEDICAL PRICE CATALOGUE"
        title="Insurance Claims & Medical Service Tariffs"
        subtitle="7-part insurer vs patient co-payment split calculator, NHIF & private scheme tracking, claim reconciliation, and departmental service tariffs."
        icon={<ShieldCheck className="w-4 h-4 text-white" />}
      />

      {/* Explicit Honesty Notice about External Insurer APIs */}
      <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-2.5 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          <strong>External Insurer API Honesty Notice:</strong> FertiCare ERP manages internal verification records, coverage rules, bill splits, claim status tracking, and reconciliation. Direct automated electronic claims submission to NHIF Tanzania or private insurer APIs requires official facility accreditation, signed API credentials, and approval from the insurer.
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="TOTAL INSURER CLAIMS"
          value={formatMoney(totalClaimed, cur)}
          sub={`${claims.length} claims across ${insurers.length} insurer(s)`}
          icon={<FileCheck2 className="w-5 h-5" />}
        />
        <ErpStatCard
          label="PAID BY INSURERS"
          value={formatMoney(totalInsurerPaid, cur)}
          sub="Reconciled insurer disbursements"
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="OUTSTANDING INSURER BALANCE"
          value={formatMoney(totalOutstanding, cur)}
          sub="Pending approval or settlement"
          icon={<Calculator className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="SERVICE PRICE CATALOGUE"
          value={medicalServices.length.toLocaleString()}
          sub="Departmental cash & tariff fees"
          icon={<BookOpen className="w-5 h-5" />}
          tone="sky"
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
            ['claims', `Claims & 7-Part Split (${claims.length})`],
            ['insurers', `Insurers & Schemes (${insurers.length})`],
            ['catalogue', `Medical Service Catalogue (${medicalServices.length})`],
          ] as Array<[InsTab, string]>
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

      {/* TAB 1: CLAIMS & 7-PART BILL SPLIT CALCULATOR */}
      {tab === 'claims' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleCreateClaim} className="lg:col-span-5 erp-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#132B67] dark:text-sky-400" /> Create Claim &amp; 7-Part Bill Split
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Patient *</label>
                <select
                  required
                  value={clmPatientId}
                  onChange={(e) => {
                    setClmPatientId(e.target.value);
                    const p = patientMap[e.target.value];
                    if (p) {
                      if (p.insurerId) setClmInsurerId(p.insurerId);
                      if (p.insuranceMembershipNo) setClmMemberNo(p.insuranceMembershipNo);
                      if (p.insuranceVerificationStatus) setClmVerifyStatus(p.insuranceVerificationStatus);
                    }
                  }}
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
                <label className="block font-semibold mb-1">Insurer *</label>
                <select
                  required
                  value={clmInsurerId}
                  onChange={(e) => {
                    setClmInsurerId(e.target.value);
                    const ins = insurers.find((i) => i.id === e.target.value);
                    if (ins) setClmCoveragePct(String(ins.defaultCoveragePercent));
                  }}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="">-- Select Insurer --</option>
                  {insurers.map((ins) => (
                    <option key={ins.id} value={ins.id}>
                      {ins.name} ({ins.defaultCoveragePercent}%)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Membership #</label>
                <input
                  type="text"
                  value={clmMemberNo}
                  onChange={(e) => setClmMemberNo(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Verification Status</label>
                <select
                  value={clmVerifyStatus}
                  onChange={(e) => setClmVerifyStatus(e.target.value as InsuranceClaim['verificationStatus'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="verified">Verified (Eligible)</option>
                  <option value="unverified">Unverified (0% waiver)</option>
                  <option value="expired">Expired (0% waiver)</option>
                  <option value="rejected">Rejected (0% waiver)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Member Type</label>
                <select
                  value={clmMemberType}
                  onChange={(e) => setClmMemberType(e.target.value as 'principal' | 'dependant')}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="principal">Principal</option>
                  <option value="dependant">Dependant</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <input
                  type="text"
                  value={clmDept}
                  onChange={(e) => setClmDept(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Services / Procedures Summary *</label>
              <input
                type="text"
                required
                value={clmSummary}
                onChange={(e) => setClmSummary(e.target.value)}
                placeholder="e.g. Consultation + CBC + Amoxicillin 500mg"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Total Service Cost ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={clmTotalCost}
                  onChange={(e) => setClmTotalCost(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Non-Covered Charges ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={clmNonCovered}
                  onChange={(e) => setClmNonCovered(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Insurer Coverage (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={clmCoveragePct}
                  onChange={(e) => setClmCoveragePct(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Paid by Patient Today ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={clmPatientPaid}
                  onChange={(e) => setClmPatientPaid(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            {/* Live 7-Part Breakdown Box */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5 font-mono text-[11px]">
              <div className="font-sans font-bold text-slate-800 dark:text-slate-100 mb-1">
                Live 7-Part Insurance Bill Split
              </div>
              {clmVerifyStatus !== 'verified' && (
                <div className="font-sans text-rose-600 font-semibold">
                  Warning: Unverified/Expired/Rejected card — 0% auto-waiver enforced. Patient bears full bill until verified.
                </div>
              )}
              <div className="flex justify-between"><span>1. Total Service Cost</span><strong>{formatMoney(liveSplit.totalServiceCost, cur)}</strong></div>
              <div className="flex justify-between"><span>2. Insurer Covered</span><strong className="text-sky-700">{formatMoney(liveSplit.insurerCoveredAmount, cur)}</strong></div>
              <div className="flex justify-between"><span>3. Patient Co-Payment</span><strong>{formatMoney(liveSplit.patientCopayment, cur)}</strong></div>
              <div className="flex justify-between"><span>4. Non-Covered Charges</span><strong>{formatMoney(liveSplit.nonCoveredCharges, cur)}</strong></div>
              <div className="flex justify-between"><span>5. Patient Payable Total</span><strong className="text-amber-700">{formatMoney(liveSplit.patientTotalDue, cur)}</strong></div>
              <div className="flex justify-between"><span>6. Claimed from Insurer</span><strong className="text-emerald-700">{formatMoney(liveSplit.amountClaimedFromInsurer, cur)}</strong></div>
              <div className="flex justify-between"><span>7. Patient Balance Due</span><strong className="text-rose-700">{formatMoney(liveSplit.patientBalanceDue, cur)}</strong></div>
            </div>

            <button
              type="submit"
              disabled={busy || !canWrite || !canManageInsurance}
              className="w-full py-2.5 rounded-xl bg-[#132B67] text-white font-bold disabled:opacity-50"
            >
              Create Insurance Claim Draft
            </button>
          </form>

          <div className="lg:col-span-7 erp-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Insurance Claims Lifecycle ({claims.length})
            </h3>
            {claims.length === 0 ? (
              <ErpEmptyState
                icon={<FileCheck2 className="w-6 h-6" />}
                title="No insurance claims recorded"
                description="Configure NHIF or private insurers first, then track claims from Draft → Pending Review → Submitted → Approved / Partially Approved / Rejected → Paid."
              />
            ) : (
              <div className="space-y-2.5 max-h-[650px] overflow-y-auto pr-1">
                {claims.map((c) => (
                  <div
                    key={c.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 text-xs space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">
                          <span className="font-mono text-[#132B67] dark:text-sky-300 mr-1.5">{c.claimNumber}</span>
                          {c.patientName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {c.insurerName} · Card #{c.membershipNumber} · {c.serviceDate} · {c.department}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          c.status === 'paid' || c.status === 'approved'
                            ? 'bg-emerald-100 text-emerald-800'
                            : c.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {c.status.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">{c.servicesSummary}</div>
                    <div className="flex flex-wrap gap-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Bill: {formatMoney(c.totalServiceCost, cur)}</span>
                      <span>Claimed: {formatMoney(c.amountClaimedFromInsurer, cur)}</span>
                      <span>Insurer Paid: {formatMoney(c.amountPaidByInsurer, cur)}</span>
                      <span className="font-bold text-amber-700">
                        Outstanding: {formatMoney(c.outstandingInsurerBalance, cur)}
                      </span>
                    </div>
                    <div className="flex gap-2 pt-1">
                      {canWrite && canManageInsurance && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditClaim(c);
                            setEcStatus(c.status);
                            setEcApproved(String(c.approvedAmount || c.amountClaimedFromInsurer));
                            setEcInsPaid(String(c.amountPaidByInsurer || 0));
                            setEcRef(c.submissionReference || '');
                            setEcRejectReason(c.rejectionReason || '');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#132B67] text-white text-[11px] font-semibold"
                        >
                          Update Status / Reconcile
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPrintClaim(c)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Printer className="w-3 h-3" /> Print Claim
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: INSURERS & SCHEMES */}
      {tab === 'insurers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveInsurer} className="lg:col-span-5 erp-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#132B67]" /> Configure Insurer / Scheme
            </h3>
            <div>
              <label className="block font-semibold mb-1">Insurer Name *</label>
              <input
                type="text"
                required
                value={insName}
                onChange={(e) => setInsName(e.target.value)}
                placeholder="e.g. NHIF Tanzania / Strategis / Jubilee / AAR"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Scheme Type</label>
                <select
                  value={insScheme}
                  onChange={(e) => setInsScheme(e.target.value as InsuranceProvider['schemeType'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="nhif">NHIF</option>
                  <option value="private">Private Health Insurance</option>
                  <option value="corporate">Corporate Scheme</option>
                  <option value="community">Community Health Fund</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Default Coverage (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={insCovPct}
                  onChange={(e) => setInsCovPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Annual Limit ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={insAnnualLimit}
                  onChange={(e) => setInsAnnualLimit(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Contact Phone</label>
                <input
                  type="text"
                  value={insPhone}
                  onChange={(e) => setInsPhone(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={insPreAuth} onChange={(e) => setInsPreAuth(e.target.checked)} />
              <span>Requires pre-authorization / approval code for procedures</span>
            </label>
            <div>
              <label className="block font-semibold mb-1">Coverage Notes / Exclusions</label>
              <textarea
                rows={2}
                value={insNotes}
                onChange={(e) => setInsNotes(e.target.value)}
                placeholder="Co-pay rules, cosmetic exclusions, claim deadlines..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !canWrite || !canManageInsurance}
              className="w-full py-2.5 rounded-xl bg-[#132B67] text-white font-bold disabled:opacity-50"
            >
              Add Insurer
            </button>
          </form>

          <div className="lg:col-span-7 erp-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Registered Insurers ({insurers.length})
            </h3>
            {insurers.length === 0 ? (
              <ErpEmptyState
                icon={<Building2 className="w-6 h-6" />}
                title="No insurance providers configured"
                description="Add NHIF, Jubilee, Strategis, AAR, or corporate medical schemes with default coverage percentages."
              />
            ) : (
              <div className="space-y-2.5">
                {insurers.map((ins) => (
                  <div
                    key={ins.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 text-xs flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {ins.name}{' '}
                        <span className="ml-1 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] uppercase">
                          {ins.schemeType}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Coverage: {ins.defaultCoveragePercent}% · Co-pay: {ins.defaultCopayPercent}% ·{' '}
                        {ins.requiresPreAuth ? 'Pre-Auth Required' : 'Direct'}
                      </div>
                      {ins.notes && <div className="text-[11px] text-slate-600 mt-0.5">{ins.notes}</div>}
                    </div>
                    <div className="text-right font-mono text-[11px] text-slate-500">{ins.contactPhone}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: MEDICAL SERVICE & PRICE CATALOGUE */}
      {tab === 'catalogue' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveService} className="lg:col-span-5 erp-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#132B67]" /> Add Medical Service / Tariff
            </h3>
            <p className="text-[11px] text-slate-500">
              Editing catalogue prices affects future orders only — historical patient invoices always preserve their original billed prices.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Service Code *</label>
                <input
                  type="text"
                  required
                  value={svcCode}
                  onChange={(e) => setSvcCode(e.target.value)}
                  placeholder="e.g. CON-01 / DNT-04"
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <select
                  value={svcDept}
                  onChange={(e) => setSvcDept(e.target.value as MedicalServiceItem['department'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="Consultation">Consultation</option>
                  <option value="Laboratory">Laboratory</option>
                  <option value="Dental">Dental</option>
                  <option value="Radiology">Radiology / Imaging</option>
                  <option value="Inpatient">Inpatient / Ward</option>
                  <option value="Procedure">Clinical Procedure</option>
                  <option value="Pharmacy">Pharmacy Service</option>
                  <option value="Other">Nursing / Other</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Service Name *</label>
              <input
                type="text"
                required
                value={svcName}
                onChange={(e) => setSvcName(e.target.value)}
                placeholder="e.g. General Doctor Consultation / Scaling & Polishing"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Cash Price ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={svcCashPrice}
                  onChange={(e) => setSvcCashPrice(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Insurance Tariff ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={svcInsPrice}
                  onChange={(e) => setSvcInsPrice(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={svcCovered} onChange={(e) => setSvcCovered(e.target.checked)} />
              <span>Eligible for insurance coverage</span>
            </label>
            <div>
              <label className="block font-semibold mb-1">Description</label>
              <input
                type="text"
                value={svcDesc}
                onChange={(e) => setSvcDesc(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !canWrite || !canManageCatalogue}
              className="w-full py-2.5 rounded-xl bg-[#132B67] text-white font-bold disabled:opacity-50"
            >
              Add to Medical Price Catalogue
            </button>
          </form>

          <div className="lg:col-span-7 erp-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Departmental Medical Services ({medicalServices.length})
            </h3>
            {medicalServices.length === 0 ? (
              <ErpEmptyState
                icon={<BookOpen className="w-6 h-6" />}
                title="No medical services configured"
                description="Define standard cash and insurance tariff fees for consultations, dental procedures, lab tests, imaging, and ward beds."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                      <th className="py-2 px-2">Code</th>
                      <th className="py-2 px-2">Service</th>
                      <th className="py-2 px-2">Dept</th>
                      <th className="py-2 px-2 text-right">Cash</th>
                      <th className="py-2 px-2 text-right">Insurance</th>
                      <th className="py-2 px-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {medicalServices.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-2 font-mono font-bold text-[#132B67] dark:text-sky-300">{s.code}</td>
                        <td className="py-2.5 px-2 font-semibold">{s.name}</td>
                        <td className="py-2.5 px-2 capitalize text-slate-500">{s.department}</td>
                        <td className="py-2.5 px-2 text-right font-mono">{formatMoney(s.cashPrice, cur)}</td>
                        <td className="py-2.5 px-2 text-right font-mono">
                          {s.isInsuranceCovered ? formatMoney(s.insuranceTariffPrice, cur) : 'Not covered'}
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          {canWrite && canManageCatalogue && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                await deleteMedicalService(tenant.id, s.id);
                                await onRefresh();
                                setBusy(false);
                              }}
                              className="p-1 rounded hover:bg-rose-50 text-rose-600"
                              title="Delete service"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: UPDATE CLAIM STATUS & RECONCILIATION */}
      {editClaim && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleUpdateClaim} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Reconcile Claim · {editClaim.claimNumber}</h3>
              <button type="button" onClick={() => setEditClaim(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Claim Status</label>
              <select
                value={ecStatus}
                onChange={(e) => setEcStatus(e.target.value as InsuranceClaimStatus)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="draft">Draft</option>
                <option value="pending_review">Pending Review</option>
                <option value="submitted">Submitted to Insurer</option>
                <option value="approved">Approved</option>
                <option value="partially_approved">Partially Approved</option>
                <option value="rejected">Rejected</option>
                <option value="paid">Paid / Settled</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Approved Amount ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={ecApproved}
                  onChange={(e) => setEcApproved(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Paid by Insurer ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={ecInsPaid}
                  onChange={(e) => setEcInsPaid(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Submission / Folio Reference #</label>
              <input
                type="text"
                value={ecRef}
                onChange={(e) => setEcRef(e.target.value)}
                placeholder="e.g. NHIF-FOLIO-2026-0842"
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            {ecStatus === 'rejected' && (
              <div>
                <label className="block font-semibold mb-1">Rejection Reason</label>
                <input
                  type="text"
                  value={ecRejectReason}
                  onChange={(e) => setEcRejectReason(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditClaim(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                Save Claim Update
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRINTABLE CLAIM SUMMARY */}
      {printClaim && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[#132B67]">INSURANCE CLAIM STATEMENT</div>
                <div className="text-base font-bold">{tenant.name}</div>
              </div>
              <button type="button" onClick={() => setPrintClaim(null)} className="print:hidden">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl">
              <div><strong>Claim #:</strong> {printClaim.claimNumber}</div>
              <div><strong>Insurer:</strong> {printClaim.insurerName}</div>
              <div><strong>Patient:</strong> {printClaim.patientName} ({printClaim.patientNumber})</div>
              <div><strong>Card #:</strong> {printClaim.membershipNumber}</div>
              <div><strong>Service Date:</strong> {printClaim.serviceDate}</div>
              <div><strong>Status:</strong> {printClaim.status.toUpperCase()}</div>
            </div>
            <div><strong>Services:</strong> {printClaim.servicesSummary}</div>
            <div className="font-mono space-y-1 border-t border-slate-200 pt-2">
              <div className="flex justify-between"><span>Total Service Cost:</span><strong>{formatMoney(printClaim.totalServiceCost, cur)}</strong></div>
              <div className="flex justify-between"><span>Insurer Covered:</span><strong>{formatMoney(printClaim.insurerCoveredAmount, cur)}</strong></div>
              <div className="flex justify-between"><span>Patient Co-Payment:</span><strong>{formatMoney(printClaim.patientCopayment, cur)}</strong></div>
              <div className="flex justify-between"><span>Non-Covered Charges:</span><strong>{formatMoney(printClaim.nonCoveredCharges, cur)}</strong></div>
              <div className="flex justify-between"><span>Amount Claimed from Insurer:</span><strong>{formatMoney(printClaim.amountClaimedFromInsurer, cur)}</strong></div>
              <div className="flex justify-between"><span>Paid by Insurer:</span><strong>{formatMoney(printClaim.amountPaidByInsurer, cur)}</strong></div>
              <div className="flex justify-between font-bold"><span>Outstanding Insurer Balance:</span><span>{formatMoney(printClaim.outstandingInsurerBalance, cur)}</span></div>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button type="button" onClick={() => setPrintClaim(null)} className="px-4 py-2 rounded-xl border border-slate-200">
                Close
              </button>
              <button type="button" onClick={() => window.print()} className="px-4 py-2 rounded-xl bg-[#132B67] text-white font-bold inline-flex items-center gap-1">
                <Printer className="w-3.5 h-3.5" /> Print Claim
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
