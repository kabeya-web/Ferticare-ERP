import React, { useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Calculator,
  CheckCircle2,
  FileText,
  Globe,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Package,
  Pill,
  Plus,
  Receipt,
  RotateCcw,
  ShieldCheck,
  ShoppingCart,
  UserX,
  Wallet,
} from 'lucide-react';
import { CalculatorWidget } from './CalculatorWidget';
import { useLanguage } from '../contexts/LanguageContext';
import { formatMoney, todayIsoDate } from '../lib/format';
import { computeDosageMilestones } from '../lib/followUpEngine';
import { DEFAULT_18_MESSAGE_TEMPLATES } from '../lib/messageTemplates';
import { calculateVat, NON_TRA_RECEIPT_DISCLAIMER_EN, NON_TRA_RECEIPT_DISCLAIMER_SW } from '../lib/vatEngine';
import { calculateInsuranceBillSplit, checkMedicineDispenseSafety } from '../lib/healthcareEngines';
import type { VatMode } from '../types/erp';

interface DemoTrainingWorkspaceProps {
  onExitDemo: () => void;
  onRegisterReal: () => void;
}

interface DemoSale {
  id: string;
  date: string;
  receipt: string;
  customer: string;
  item: string;
  qty: number;
  unitPrice: number;
  vatMode: VatMode;
  vatAmount: number;
  total: number;
  paid: number;
}

interface DemoDoc {
  id: string;
  type: 'proforma' | 'invoice' | 'receipt';
  number: string;
  customer: string;
  subtotal: number;
  vatMode: VatMode;
  vatAmount: number;
  total: number;
  paid: number;
  status: string;
}

const INITIAL_DEMO_PRODUCTS = [
  { id: 'dp1', name: 'Prenatal Folic Acid + DHA (Sample)', sku: 'DEMO-01', stock: 24, price: 120000 },
  { id: 'dp2', name: 'CoQ10 Cellular Support (Sample)', sku: 'DEMO-02', stock: 18, price: 95000 },
  { id: 'dp3', name: 'Omega-3 Pure Fish Oil (Sample)', sku: 'DEMO-03', stock: 32, price: 75000 },
  { id: 'dp4', name: 'Vitamin D3 10,000 IU (Sample)', sku: 'DEMO-04', stock: 14, price: 85000 },
];

export const DemoTrainingWorkspace: React.FC<DemoTrainingWorkspaceProps> = ({
  onExitDemo,
  onRegisterReal,
}) => {
  const { language, setLanguage, pick } = useLanguage();
  const [workspaceProfile, setWorkspaceProfile] = useState<'retail' | 'medwin'>('medwin');
  const [tab, setTab] = useState<'overview' | 'sales' | 'invoices' | 'dosage' | 'messages'>('overview');
  const [medwinDept, setMedwinDept] = useState<
    'reception' | 'triage' | 'consultation' | 'dental' | 'laboratory' | 'pharmacy' | 'insurance' | 'admin'
  >('reception');
  const [medwinTeeth, setMedwinTeeth] = useState<Record<number, string>>({
    16: 'caries',
    26: 'filled',
    36: 'root_canal',
    48: 'extraction_needed',
  });
  const [medwinSelectedTooth, setMedwinSelectedTooth] = useState<number>(16);
  const [medwinInsVerified, setMedwinInsVerified] = useState<'verified' | 'unverified'>('verified');
  const [calcOpen, setCalcOpen] = useState(false);

  const [products, setProducts] = useState(INITIAL_DEMO_PRODUCTS);
  const [sales, setSales] = useState<DemoSale[]>([
    {
      id: 'ds1',
      date: todayIsoDate(),
      receipt: 'DEMO-RCP-101',
      customer: 'Neema Juma (Demo)',
      item: 'Prenatal Folic Acid + DHA (Sample)',
      qty: 1,
      unitPrice: 120000,
      vatMode: 'none',
      vatAmount: 0,
      total: 120000,
      paid: 120000,
    },
    {
      id: 'ds2',
      date: todayIsoDate(),
      receipt: 'DEMO-RCP-102',
      customer: 'Hassan Omary (Demo)',
      item: 'CoQ10 Cellular Support (Sample)',
      qty: 2,
      unitPrice: 95000,
      vatMode: 'exclusive',
      vatAmount: 34200,
      total: 224200,
      paid: 150000,
    },
  ]);

  const [docs, setDocs] = useState<DemoDoc[]>([
    {
      id: 'dd1',
      type: 'proforma',
      number: 'DEMO-PRO-2026-01',
      customer: 'Upendo Clinic (Demo)',
      subtotal: 480000,
      vatMode: 'exclusive',
      vatAmount: 86400,
      total: 566400,
      paid: 0,
      status: 'issued',
    },
  ]);

  const [dosagePlans, setDosagePlans] = useState(() => {
    const start = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    return [
      {
        id: 'df1',
        patient: 'Neema Juma (Demo)',
        phone: '+255 712 000 111',
        product: 'Prenatal Folic Acid + DHA (Sample)',
        dosageDate: start,
        milestones: computeDosageMilestones(start, 'Neema Juma', 'Prenatal Folic Acid + DHA', 'Demo Training Shop', language),
      },
    ];
  });

  const [approvedNotice, setApprovedNotice] = useState<string | null>(null);
  const [saleCustomer, setSaleCustomer] = useState('Asha Bakari (Demo)');
  const [saleProdId, setSaleProdId] = useState('dp1');
  const [saleQty, setSaleQty] = useState(1);
  const [saleVatMode, setSaleVatMode] = useState<VatMode>('none');

  const totalSales = sales.reduce((s, x) => s + x.total, 0);
  const totalPaid = sales.reduce((s, x) => s + x.paid, 0);
  const totalDebt = Math.max(0, totalSales - totalPaid);

  const handleRecordDemoSale = (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find((p) => p.id === saleProdId) || products[0];
    const subtotal = prod.price * saleQty;
    const vat = calculateVat(subtotal, saleVatMode, 18);
    const nextSale: DemoSale = {
      id: `ds_${Date.now()}`,
      date: todayIsoDate(),
      receipt: `DEMO-RCP-${100 + sales.length + 1}`,
      customer: saleCustomer.trim() || 'Walk-in (Demo)',
      item: prod.name,
      qty: saleQty,
      unitPrice: prod.price,
      vatMode: saleVatMode,
      vatAmount: vat.vatAmount,
      total: vat.grandTotal,
      paid: vat.grandTotal,
    };
    setSales((prev) => [nextSale, ...prev]);
    setProducts((prev) =>
      prev.map((p) => (p.id === prod.id ? { ...p, stock: Math.max(0, p.stock - saleQty) } : p))
    );
    setApprovedNotice(`Demo sale ${nextSale.receipt} recorded locally (ZERO Firestore writes).`);
  };

  const handleConvertDemoProforma = (docItem: DemoDoc) => {
    const inv: DemoDoc = {
      ...docItem,
      id: `dd_inv_${Date.now()}`,
      type: 'invoice',
      number: `DEMO-INV-${Date.now().toString().slice(-4)}`,
      status: 'issued',
    };
    setDocs((prev) => [inv, ...prev]);
    setApprovedNotice(
      `Converted ${docItem.number} → ${inv.number}. 18% VAT (${formatMoney(inv.vatAmount, 'TZS')}) carried forward cleanly without double-charging!`
    );
  };

  const handleResetDemo = () => {
    setProducts(INITIAL_DEMO_PRODUCTS);
    setApprovedNotice('Demo training workspace reset cleanly.');
  };

  return (
    <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex flex-col">
      {/* Permanent Isolated Demo Training Mode Banner */}
      <div className="sticky top-0 z-40 bg-[#DC2626] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-md">
        <div className="flex items-center gap-2 text-xs font-extrabold tracking-wide">
          <span className="px-2 py-0.5 rounded bg-white text-[#DC2626] uppercase text-[10px]">
            DEMO TRAINING MODE
          </span>
          <span>
            {pick(
              'Mazingira salama ya kujifunzia — data zote ni za mazoezi tu na hazihifadhiwi kwenye hifadhidata halisi.',
              'Isolated practice sandbox — sample data only; ZERO changes are written to live Firestore databases.'
            )}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCalcOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold"
          >
            <Calculator className="w-3.5 h-3.5" />
            Calc
          </button>
          <button
            type="button"
            onClick={() => setLanguage(language === 'sw' ? 'en' : 'sw')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold"
          >
            <Globe className="w-3.5 h-3.5" />
            {language.toUpperCase()}
          </button>
          <button
            type="button"
            onClick={handleResetDemo}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={onRegisterReal}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white text-[#0F265C] hover:bg-sky-50 text-xs font-extrabold"
          >
            {pick('Jisajili Biashara Halisi', 'Register Real Business')}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onExitDemo}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/25 hover:bg-black/40 text-xs font-bold"
          >
            <LogOut className="w-3.5 h-3.5" />
            Exit
          </button>
        </div>
      </div>

      {/* Main Demo Container */}
      <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
        {/* Workspace Switcher: MEDWIN PHARMACY & DENTAL CLINIC (DEMO) vs Retail Shop Sandbox */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-rose-600">
              ORDINARY DEMO TENANT · NEVER SUPER ADMIN · ZERO PRODUCTION WRITES
            </div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              {workspaceProfile === 'medwin'
                ? 'MEDWIN PHARMACY & DENTAL CLINIC (DEMO)'
                : 'FertiCare Retail & Supplements Training Shop (DEMO)'}
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setWorkspaceProfile('medwin')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                workspaceProfile === 'medwin'
                  ? 'bg-[#0F265C] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              Medwin Pharmacy &amp; Dental Clinic (8 Depts)
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceProfile('retail')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                workspaceProfile === 'retail'
                  ? 'bg-[#0F265C] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              Retail / Supplements Sandbox
            </button>
          </div>
        </div>

        {workspaceProfile === 'medwin' ? (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['reception', '1. Reception & Queue'],
                  ['triage', '2. Nursing Triage'],
                  ['consultation', '3. Doctor Consultation'],
                  ['dental', '4. Dental 32-Tooth FDI'],
                  ['laboratory', '5. Laboratory'],
                  ['pharmacy', '6. Pharmacy Dispensing'],
                  ['insurance', '7. NHIF / Insurance Split'],
                  ['admin', '8. Facility Admin'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMedwinDept(id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors ${
                    medwinDept === id
                      ? 'bg-[#0F265C] text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {medwinDept === 'reception' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                <div className="font-bold text-sm">DEMO Patient Index &amp; Live Queue — MEDWIN PHARMACY &amp; DENTAL CLINIC</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {[
                    { id: 'DEMO-PAT-0001', q: 'DEMO-Q-001', name: 'Amina Juma (DEMO)', dept: 'Dental Clinic', ins: 'NHIF Verified', status: 'In Consultation' },
                    { id: 'DEMO-PAT-0002', q: 'DEMO-Q-002', name: 'Daniel Mushi (DEMO)', dept: 'Outpatient Clinic', ins: 'Cash / Self-pay', status: 'Triaged' },
                    { id: 'DEMO-PAT-0003', q: 'DEMO-Q-003', name: 'Grace Mwamba (DEMO)', dept: 'Pharmacy Dispensing', ins: 'Jubilee Verified', status: 'Waiting' },
                  ].map((p) => (
                    <div key={p.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                      <div className="flex justify-between font-mono font-bold text-[#0F265C] dark:text-sky-300">
                        <span>{p.q}</span>
                        <span>{p.id}</span>
                      </div>
                      <div className="font-bold text-slate-900 dark:text-white">{p.name}</div>
                      <div className="text-slate-500">{p.dept} · {p.ins}</div>
                      <span className="inline-block px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                        {p.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {medwinDept === 'triage' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                <div className="font-bold text-sm">DEMO Nursing Triage &amp; Critical Vital Flagging</div>
                <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-1">
                  <div className="font-bold text-rose-800 dark:text-rose-200">
                    DEMO-PAT-0002 · Daniel Mushi (DEMO) — BP 168/102 mmHg · Temp 39.2°C · SpO2 97% · BMI 26.4
                  </div>
                  <div className="text-rose-700 dark:text-rose-300">
                    Auto-flagged: Hypertensive alert (BP &gt;= 160/100) • High fever (&gt;= 39.0°C) — escalated to Attending Clinician.
                  </div>
                </div>
              </div>
            )}

            {medwinDept === 'consultation' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                <div className="font-bold text-sm">DEMO Doctor SOAP Consultation (Immutable Finalized Note + Audited Amendment)</div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex justify-between">
                    <strong>DEMO-CON-001 · Dr. K. Mwalimu (DEMO)</strong>
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">FINALIZED &amp; LOCKED</span>
                  </div>
                  <div><strong>Diagnosis:</strong> Acute Bacterial Pulpitis Tooth #16 (ICD K04.0)</div>
                  <div><strong>Orders Placed:</strong> Periapical Dental X-Ray + DEMO-RX-0001 (Amoxicillin 500mg TDS ×5d)</div>
                  <div className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-900">
                    <strong>Audited Addendum:</strong> Updated analgesic to Paracetamol 1g TDS after patient reported NSAID sensitivity.
                  </div>
                </div>
              </div>
            )}

            {medwinDept === 'dental' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-sm">DEMO Interactive 32-Tooth FDI Odontogram — Amina Juma (DEMO)</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(['healthy', 'caries', 'filled', 'root_canal', 'crown', 'extraction_needed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setMedwinTeeth((prev) => ({ ...prev, [medwinSelectedTooth]: st }))}
                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold capitalize"
                      >
                        Set #{medwinSelectedTooth}: {st.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-8 sm:grid-cols-16 gap-1.5">
                  {[18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38].map((n) => {
                    const st = medwinTeeth[n] || 'healthy';
                    const color =
                      st === 'caries'
                        ? 'bg-rose-500 text-white border-rose-700'
                        : st === 'filled'
                          ? 'bg-sky-500 text-white border-sky-700'
                          : st === 'root_canal'
                            ? 'bg-purple-600 text-white border-purple-800'
                            : st === 'crown'
                              ? 'bg-amber-400 text-slate-900 border-amber-600'
                              : st === 'extraction_needed'
                                ? 'bg-red-700 text-white border-red-900'
                                : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700';
                    return (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setMedwinSelectedTooth(n)}
                        className={`h-10 rounded-lg border-2 font-mono font-bold text-[11px] ${color} ${
                          medwinSelectedTooth === n ? 'ring-2 ring-[#0F265C]' : ''
                        }`}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {medwinDept === 'laboratory' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                <div className="font-bold text-sm">DEMO Laboratory Workflow (10-Step Sample → Verified Report)</div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap justify-between gap-2">
                  <div>
                    <div className="font-mono font-bold text-[#0F265C] dark:text-sky-300">DEMO-LAB-2026-0001 · Full Blood Picture (CBC)</div>
                    <div>Patient: Daniel Mushi (DEMO) · Result: Hb 13.8 g/dL (Ref 13.0–17.0) · WBC 11.4 ×10⁹/L</div>
                  </div>
                  <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-800 font-bold self-center">VERIFIED</span>
                </div>
              </div>
            )}

            {medwinDept === 'pharmacy' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                <div className="font-bold text-sm">DEMO Pharmacy Batch &amp; Expiry Safety Check (Expired Batches Strictly Blocked)</div>
                {(() => {
                  const expiredCheck = checkMedicineDispenseSafety(
                    {
                      name: 'Amoxicillin 500mg Caps (DEMO-BN-OLD)',
                      stockQuantity: 15,
                      expiryDate: '2024-12-31',
                      batchNumber: 'DEMO-BN-OLD',
                    },
                    2,
                    '2026-12-26'
                  );
                  const validCheck = checkMedicineDispenseSafety(
                    {
                      name: 'Amoxicillin 500mg Caps (DEMO-BN-2026A)',
                      stockQuantity: 42,
                      expiryDate: '2028-06-30',
                      batchNumber: 'DEMO-BN-2026A',
                    },
                    2,
                    '2026-12-26'
                  );
                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 space-y-1">
                        <div className="font-bold text-rose-800 dark:text-rose-200">BLOCKED: Expired Batch (#DEMO-BN-OLD)</div>
                        <div className="text-rose-700 dark:text-rose-300">{expiredCheck.reason}</div>
                      </div>
                      <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 space-y-1">
                        <div className="font-bold text-emerald-800 dark:text-emerald-200">ALLOWED: Active Batch (#DEMO-BN-2026A)</div>
                        <div className="text-emerald-700 dark:text-emerald-300">
                          Safe to dispense ({validCheck.allowed ? 'Safety check passed' : validCheck.reason}) — Stock 42 packs, Expires 2028-06-30.
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {medwinDept === 'insurance' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-sm">DEMO 7-Part NHIF / Private Insurance Bill Split</div>
                  <button
                    type="button"
                    onClick={() => setMedwinInsVerified((v) => (v === 'verified' ? 'unverified' : 'verified'))}
                    className="px-3 py-1.5 rounded-lg bg-[#0F265C] text-white font-bold"
                  >
                    Toggle Card Status: {medwinInsVerified.toUpperCase()}
                  </button>
                </div>
                {(() => {
                  const split = calculateInsuranceBillSplit({
                    totalServiceCost: 250000,
                    nonCoveredCharges: 20000,
                    coveragePercent: 80,
                    verificationStatus: medwinInsVerified,
                    amountPaidByPatient: 40000,
                    amountPaidByInsurer: 0,
                  });
                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">Total Bill: <strong>{formatMoney(split.totalServiceCost, 'TZS')}</strong></div>
                      <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40">Insurer Cover: <strong>{formatMoney(split.insurerCoveredAmount, 'TZS')}</strong></div>
                      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40">Patient Payable: <strong>{formatMoney(split.patientTotalDue, 'TZS')}</strong></div>
                      <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40">Insurer Claim: <strong>{formatMoney(split.amountClaimedFromInsurer, 'TZS')}</strong></div>
                    </div>
                  );
                })()}
              </div>
            )}

            {medwinDept === 'admin' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2 text-xs">
                <div className="font-bold text-sm">DEMO Facility Configuration — MEDWIN PHARMACY &amp; DENTAL CLINIC</div>
                <p className="text-slate-600 dark:text-slate-300">
                  Business Type: <strong>Pharmacy + Dental Clinic</strong> · 8 Departments active (Reception, Doctor Consultation, Nursing/Triage, Dental Clinic, Laboratory, Pharmacy Dispensing, Insurance/Billing, Administration). Isolated showcase tenant — never granted Super Admin privileges and never mixed with production tenants like TABASAMU FERTILITY CARE.
                </p>
              </div>
            )}
          </div>
        ) : (
          <>
        {/* Nav Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'overview', label: pick('Muhtasari & Bidhaa', 'Dashboard & Stock'), icon: <LayoutDashboard className="w-4 h-4" /> },
              { id: 'sales', label: pick('Mauzo & VAT 18%', 'Sales POS & 18% VAT'), icon: <ShoppingCart className="w-4 h-4" /> },
              { id: 'invoices', label: pick('Proforma & Ankara', 'Proforma & Invoices'), icon: <FileText className="w-4 h-4" /> },
              { id: 'dosage', label: pick('Dozi (10/20/30) & Saa 72', 'Dosage (10/20/30) & 72h'), icon: <Pill className="w-4 h-4" /> },
              { id: 'messages', label: pick('Violezo 18 vya Ujumbe', '18 Official Templates'), icon: <MessageSquare className="w-4 h-4" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-colors ${
                tab === t.id
                  ? 'bg-[#0F265C] text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {approvedNotice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {approvedNotice}
            </span>
            <button type="button" onClick={() => setApprovedNotice(null)} className="underline">
              OK
            </button>
          </div>
        )}

        {tab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-5 rounded-2xl bg-[#0F265C] text-white space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-sky-200 font-bold">Demo Sales Total</div>
                <div className="text-2xl font-extrabold font-mono-num">{formatMoney(totalSales, 'TZS')}</div>
                <div className="text-xs text-sky-200/80">{sales.length} practice transaction(s)</div>
              </div>
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">Payments Collected</div>
                <div className="text-2xl font-extrabold font-mono-num text-emerald-700">{formatMoney(totalPaid, 'TZS')}</div>
                <div className="text-xs text-slate-500">Local practice ledger</div>
              </div>
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">Outstanding Demo Debt</div>
                <div className="text-2xl font-extrabold font-mono-num text-rose-600">{formatMoney(totalDebt, 'TZS')}</div>
                <div className="text-xs text-slate-500">Purpose-tracked balance</div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="text-sm font-bold flex items-center gap-2">
                <Package className="w-4 h-4 text-[#0F265C]" />
                Practice Product Catalogue
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {products.map((p) => (
                  <div key={p.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">{p.name}</div>
                    <div className="text-[11px] font-mono-num text-slate-500">SKU: {p.sku} · Stock: {p.stock}</div>
                    <div className="text-sm font-extrabold font-mono-num text-[#0F265C] dark:text-sky-300">
                      {formatMoney(p.price, 'TZS')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'sales' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={handleRecordDemoSale}
              className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold">Practice POS Sale (with Optional 18% VAT)</h3>
              <div>
                <label className="block font-semibold mb-1">Customer Name</label>
                <input
                  type="text"
                  value={saleCustomer}
                  onChange={(e) => setSaleCustomer(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block font-semibold mb-1">Product</label>
                  <select
                    value={saleProdId}
                    onChange={(e) => setSaleProdId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatMoney(p.price, 'TZS')})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Qty</label>
                  <input
                    type="number"
                    min={1}
                    value={saleQty}
                    onChange={(e) => setSaleQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Optional VAT (18%)</label>
                <select
                  value={saleVatMode}
                  onChange={(e) => setSaleVatMode(e.target.value as VatMode)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="none">No VAT (0%)</option>
                  <option value="exclusive">Add 18% VAT Exclusive</option>
                  <option value="inclusive">Prices Include 18% VAT</option>
                </select>
              </div>
              <p className="text-[10px] text-slate-500">
                {language === 'sw' ? NON_TRA_RECEIPT_DISCLAIMER_SW : NON_TRA_RECEIPT_DISCLAIMER_EN}
              </p>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-[#0F265C] hover:bg-[#162C6B] text-white font-bold rounded-xl"
              >
                <Plus className="w-4 h-4" />
                Record Practice Sale
              </button>
            </form>

            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#0F265C]" />
                Practice Sales Register ({sales.length})
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {sales.map((s) => (
                  <div key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {s.receipt} · {s.customer}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {s.item} x{s.qty} · VAT: {formatMoney(s.vatAmount, 'TZS')} ({s.vatMode})
                      </div>
                    </div>
                    <div className="font-mono-num font-bold text-[#0F265C] dark:text-sky-300">
                      {formatMoney(s.total, 'TZS')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'invoices' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#0F265C]" />
              Proforma → Invoice Conversion (Zero Double-VAT Demo)
            </h3>
            <div className="space-y-3">
              {docs.map((d) => (
                <div key={d.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {d.number} <span className="uppercase text-[10px] px-2 py-0.5 rounded bg-sky-50 text-[#0F265C] ml-1">{d.type}</span>
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {d.customer} · Subtotal {formatMoney(d.subtotal, 'TZS')} + VAT 18% ({formatMoney(d.vatAmount, 'TZS')}) = <strong>{formatMoney(d.total, 'TZS')}</strong>
                    </div>
                  </div>
                  {d.type === 'proforma' && (
                    <button
                      type="button"
                      onClick={() => handleConvertDemoProforma(d)}
                      className="px-3.5 py-2 bg-[#0F265C] text-white font-bold rounded-xl"
                    >
                      Convert to Invoice (No Double VAT)
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'dosage' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="text-sm font-bold flex items-center gap-2">
                <BellRing className="w-4 h-4 text-amber-600" />
                Patient Dosage Day 10 / 20 / 30 (Human Approval Required)
              </div>
              {dosagePlans.map((d) => (
                <div key={d.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                  <div className="font-bold">{d.patient} · {d.product}</div>
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-[11px]">
                    <strong>Day 10 Reminder Due ({d.milestones.day_10.dueDate}):</strong> {d.milestones.day_10.messageBody}
                  </div>
                  <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-950 text-[11px]">
                    <strong>Day 30 Safety Check ({d.milestones.day_30.dueDate}):</strong> {d.milestones.day_30.messageBody}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDosagePlans((prev) => prev);
                      setApprovedNotice('Demo approval simulated locally — in a live shop, this dispatches via NextSMS or WhatsApp Cloud API only after staff approval.');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0F265C] text-white font-bold rounded-lg"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Practice Approve &amp; Send
                  </button>
                </div>
              ))}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="text-sm font-bold flex items-center gap-2">
                <UserX className="w-4 h-4 text-rose-600" />
                Separate 72-Hour Non-Purchaser Queue
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                <div className="font-bold">Rehema Musa (Demo) · 84h since sign-up · 0 purchases</div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Habari Rehema Musa, tunakusalimia kutoka Demo Training Shop. Tuliona ulijisajili nasi hivi karibuni na bado hujapata huduma au bidhaa. Tunawezaje kukusaidia leo?
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setApprovedNotice('Demo 72-hour non-purchaser follow-up approved locally. Completely separate from dosage follow-ups.')
                  }
                  className="px-3.5 py-1.5 bg-emerald-600 text-white font-bold rounded-lg"
                >
                  Practice Approve 72h Message
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'messages' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold">
              All 18 Official Bilingual Templates ({language === 'sw' ? 'Kiswahili' : 'English'})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {DEFAULT_18_MESSAGE_TEMPLATES.map((t) => (
                <div key={t.key} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                  <div className="font-bold text-[#0F265C] dark:text-sky-300">
                    {language === 'sw' ? t.nameSw : t.nameEn}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    {language === 'sw' ? t.bodySw : t.bodyEn}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
          </>
        )}
      </div>

      <CalculatorWidget open={calcOpen} onClose={() => setCalcOpen(false)} />
    </div>
  );
};
