import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Droplets,
  HeartPulse,
  Phone,
  Printer,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  X,
} from 'lucide-react';
import { isSafeMediaUrl } from '../lib/format';
import type { PatientRecord, Tenant } from '../types/erp';

export type PatientCardTheme = 'obsidian' | 'emerald' | 'cobalt' | 'titanium';

const CARD_THEMES: Record<
  PatientCardTheme,
  {
    label: string;
    surface: string;
    border: string;
    accentText: string;
    chipGold: boolean;
    swatch: string;
  }
> = {
  obsidian: {
    label: 'Obsidian Navy',
    surface:
      'bg-[linear-gradient(135deg,#07132C_0%,#0E2556_46%,#144A84_100%)]',
    border: 'border-sky-300/20',
    accentText: 'text-sky-200',
    chipGold: true,
    swatch: 'bg-[#0E2556]',
  },
  emerald: {
    label: 'Emerald Care',
    surface:
      'bg-[linear-gradient(135deg,#04231C_0%,#0A493A_48%,#0F765D_100%)]',
    border: 'border-emerald-300/20',
    accentText: 'text-emerald-200',
    chipGold: true,
    swatch: 'bg-[#0A493A]',
  },
  cobalt: {
    label: 'Royal Cobalt',
    surface:
      'bg-[linear-gradient(135deg,#0C1A42_0%,#1A3A8A_48%,#1D66B8_100%)]',
    border: 'border-blue-300/20',
    accentText: 'text-blue-200',
    chipGold: false,
    swatch: 'bg-[#1A3A8A]',
  },
  titanium: {
    label: 'Graphite Titanium',
    surface:
      'bg-[linear-gradient(135deg,#0F172A_0%,#1E293B_50%,#334155_100%)]',
    border: 'border-slate-300/20',
    accentText: 'text-slate-200',
    chipGold: false,
    swatch: 'bg-[#1E293B]',
  },
};

function getInitials(fullName: string): string {
  const parts = (fullName || 'PT')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'PT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getFacilityCardLabel(businessType?: string): string {
  switch (businessType) {
    case 'dispensary':
      return 'DISPENSARY HEALTH CARD';
    case 'clinic':
      return 'CLINIC MEMBER CARD';
    case 'hospital':
      return 'HOSPITAL PATIENT CARD';
    case 'pharmacy':
      return 'PHARMACY CARE CARD';
    case 'laboratory':
      return 'DIAGNOSTIC LAB CARD';
    case 'dental_clinic':
      return 'DENTAL CARE CARD';
    default:
      return 'HEALTHCARE PATIENT CARD';
  }
}

function getPatientStatusInfo(patient: PatientRecord): {
  label: string;
  tone: 'emerald' | 'sky' | 'amber' | 'rose';
} {
  if (patient.insurerName) {
    if (patient.insuranceVerificationStatus === 'verified') {
      return { label: 'VERIFIED INSURED', tone: 'emerald' };
    }
    if (
      patient.insuranceVerificationStatus === 'expired' ||
      patient.insuranceVerificationStatus === 'rejected'
    ) {
      return {
        label: patient.insuranceVerificationStatus === 'expired' ? 'INSURANCE EXPIRED' : 'COVERAGE HOLD',
        tone: 'rose',
      };
    }
    return { label: 'INSURED · PENDING', tone: 'amber' };
  }
  return { label: 'ACTIVE · SELF-PAY', tone: 'sky' };
}

function defaultThemeFor(tenant: Pick<Tenant, 'businessType'>, patient: PatientRecord): PatientCardTheme {
  if (tenant.businessType === 'dispensary') return 'emerald';
  if (patient.insurerName && patient.insuranceVerificationStatus === 'verified') return 'cobalt';
  return 'obsidian';
}

/**
 * Deterministic Code-128 style barcode bars generated from the patient number
 * so every patient card carries a clean, scannable-style barcode strip.
 */
function BarcodeStrip({ value, height = 28 }: { value: string; height?: number }) {
  const bars = useMemo(() => {
    const clean = (value || 'PAT-0000').toUpperCase();
    const widths: number[] = [2, 1, 2, 1, 1, 2]; // start guard
    for (let i = 0; i < clean.length; i++) {
      const code = clean.charCodeAt(i);
      widths.push(
        ((code >> 0) & 1) + 1,
        ((code >> 1) & 1) + 1,
        ((code >> 2) & 1) + 1,
        ((code >> 3) & 1) + 1,
        ((code >> 4) & 1) + 1,
        ((code >> 5) & 1) + 1
      );
    }
    widths.push(2, 1, 1, 2, 1, 2); // stop guard
    return widths;
  }, [value]);

  const totalUnits = bars.reduce((sum, w) => sum + w, 0);
  let cursor = 0;

  return (
    <svg
      viewBox={`0 0 ${totalUnits} ${height}`}
      className="w-full h-full block"
      preserveAspectRatio="none"
      role="img"
      aria-label={`Patient barcode ${value}`}
    >
      {bars.map((w, idx) => {
        const x = cursor;
        cursor += w;
        if (idx % 2 !== 0) return null;
        return <rect key={idx} x={x} y={0} width={w} height={height} fill="#0F172A" />;
      })}
    </svg>
  );
}

/**
 * Real scannable QR code tile powered by the `qrcode` package.
 */
function PatientQrTile({ payload, size = 64 }: { payload: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(payload, {
      width: Math.max(128, size * 2),
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0A1D4D',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [payload, size]);

  return (
    <div
      className="bg-white rounded-xl p-1.5 shadow-md ring-1 ring-white/40 flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      {dataUrl ? (
        <img
          src={dataUrl}
          alt="Patient verification QR code"
          className="w-full h-full object-contain rounded-sm"
        />
      ) : (
        <div className="w-full h-full rounded-sm bg-slate-100 flex items-center justify-center text-[9px] font-mono font-bold text-slate-500">
          QR
        </div>
      )}
    </div>
  );
}

/**
 * Metallic EMV Smart Chip graphic for authentic modern digital bank card aesthetic.
 */
function EmvChip({ gold }: { gold: boolean }) {
  return (
    <svg
      viewBox="0 0 44 32"
      className="w-9 h-6.5 shrink-0 drop-shadow-xs"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gold ? 'chipGold' : 'chipSilver'} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={gold ? '#FDE68A' : '#F1F5F9'} />
          <stop offset="50%" stopColor={gold ? '#D99B26' : '#CBD5E1'} />
          <stop offset="100%" stopColor={gold ? '#F5D06B' : '#94A3B8'} />
        </linearGradient>
      </defs>
      <rect
        x="1"
        y="1"
        width="42"
        height="30"
        rx="5"
        fill={`url(#${gold ? 'chipGold' : 'chipSilver'})`}
        stroke={gold ? '#92600A' : '#475569'}
        strokeWidth="1"
      />
      <path
        d="M15 1 V31 M29 1 V31 M1 11 H15 M29 11 H43 M1 21 H15 M29 21 H43 M15 16 H29"
        stroke={gold ? '#784D06' : '#475569'}
        strokeWidth="0.9"
        strokeOpacity="0.65"
        fill="none"
      />
    </svg>
  );
}

export interface BankStylePatientCardProps {
  patient: PatientRecord;
  tenant: Pick<Tenant, 'id' | 'name' | 'logoUrl' | 'phone' | 'address' | 'businessType'>;
  theme?: PatientCardTheme;
  side?: 'front' | 'back';
  compact?: boolean;
  onClick?: () => void;
  actions?: React.ReactNode;
}

export function BankStylePatientCard({
  patient,
  tenant,
  theme,
  side = 'front',
  compact = false,
  onClick,
  actions,
}: BankStylePatientCardProps) {
  const resolvedTheme = theme || defaultThemeFor(tenant, patient);
  const style = CARD_THEMES[resolvedTheme];
  const statusInfo = getPatientStatusInfo(patient);
  const qrPayload = `FERTICARE|${tenant.id}|${patient.patientNumber}|${patient.fullName}`;
  const hasPhoto = Boolean(patient.photoUrl && isSafeMediaUrl(patient.photoUrl));
  const hasLogo = Boolean(tenant.logoUrl && isSafeMediaUrl(tenant.logoUrl));
  const hasAllergy = Boolean(patient.allergies && patient.allergies.trim().length > 0);
  const facilityLabel = getFacilityCardLabel(tenant.businessType);

  const statusClasses =
    statusInfo.tone === 'emerald'
      ? 'bg-emerald-400/20 text-emerald-100 border-emerald-300/35'
      : statusInfo.tone === 'rose'
        ? 'bg-rose-500/25 text-rose-100 border-rose-300/40'
        : statusInfo.tone === 'amber'
          ? 'bg-amber-400/20 text-amber-100 border-amber-300/35'
          : 'bg-sky-400/20 text-sky-100 border-sky-300/35';

  return (
    <div className="flex flex-col rounded-[22px] bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-[0_12px_28px_-14px_rgba(10,25,65,0.28)] overflow-hidden transition-transform duration-200 hover:-translate-y-0.5">
      {/* Bank-Card Face */}
      <div
        onClick={onClick}
        role={onClick ? 'button' : undefined}
        tabIndex={onClick ? 0 : undefined}
        onKeyDown={
          onClick
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onClick();
                }
              }
            : undefined
        }
        className={`bank-patient-card relative text-white overflow-hidden select-none ${style.surface} ${
          onClick ? 'cursor-pointer' : ''
        } ${compact ? 'p-4' : 'p-5'}`}
      >
        {/* Subtle metallic sheen & guilloché wave security pattern */}
        <div
          className="pointer-events-none absolute inset-0 opacity-25"
          aria-hidden="true"
        >
          <div className="absolute -top-24 -right-20 w-64 h-64 rounded-full bg-white/25 blur-3xl" />
          <div className="absolute -bottom-24 -left-16 w-56 h-56 rounded-full bg-sky-300/20 blur-3xl" />
          <svg
            viewBox="0 0 420 260"
            className="w-full h-full object-cover opacity-30"
            preserveAspectRatio="none"
          >
            <path
              d="M-20 190 Q 90 120 210 185 T 440 165"
              fill="none"
              stroke="white"
              strokeWidth="0.9"
            />
            <path
              d="M-20 205 Q 100 135 220 200 T 440 180"
              fill="none"
              stroke="white"
              strokeWidth="0.7"
            />
            <path
              d="M-20 220 Q 110 150 230 215 T 440 195"
              fill="none"
              stroke="white"
              strokeWidth="0.5"
            />
          </svg>
        </div>

        {side === 'front' ? (
          <div className="relative z-10 space-y-3.5">
            {/* TOP ROW: Facility Branding + Contactless & Status */}
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/15 backdrop-blur-xs border border-white/25 flex items-center justify-center overflow-hidden shrink-0">
                  {hasLogo ? (
                    <img
                      src={tenant.logoUrl}
                      alt={tenant.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Building2 className="w-4.5 h-4.5 text-white" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-display font-extrabold tracking-tight text-white truncate">
                    {tenant.name}
                  </div>
                  <div className={`text-[9.5px] font-bold uppercase tracking-[0.16em] ${style.accentText}`}>
                    {facilityLabel}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <Wifi className="w-3.5 h-3.5 text-white/65 rotate-90" aria-hidden="true" />
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider rounded-md border ${statusClasses}`}
                >
                  {statusInfo.tone === 'emerald' ? (
                    <ShieldCheck className="w-3 h-3" />
                  ) : statusInfo.tone === 'rose' ? (
                    <ShieldAlert className="w-3 h-3" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3" />
                  )}
                  {statusInfo.label}
                </span>
              </div>
            </div>

            {/* MIDDLE ROW: Photo + Chip + Patient Name & Number + Scannable QR */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {/* Patient Portrait / Monogram + EMV Chip Stack */}
                <div className="flex flex-col items-center gap-1.5 shrink-0">
                  <div className="w-13 h-13 rounded-2xl overflow-hidden bg-white/15 border-2 border-white/35 shadow-md flex items-center justify-center">
                    {hasPhoto ? (
                      <img
                        src={patient.photoUrl}
                        alt={patient.fullName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="font-display font-extrabold text-base tracking-wide text-white">
                        {getInitials(patient.fullName)}
                      </span>
                    )}
                  </div>
                  {!compact && <EmvChip gold={style.chipGold} />}
                </div>

                {/* Prominent Name, Embossed Patient Number & Demographics */}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-[9.5px] uppercase tracking-[0.14em] text-white/65 font-semibold">
                    Patient Cardholder
                  </div>
                  <div className="text-base sm:text-[17px] font-display font-extrabold tracking-tight text-white truncate leading-snug">
                    {patient.fullName}
                  </div>
                  <div className="font-mono-num text-[13px] sm:text-sm font-bold tracking-[0.14em] text-amber-200/95 truncate">
                    {patient.patientNumber}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-white/85 pt-0.5">
                    {patient.phone && (
                      <span className="inline-flex items-center gap-1 font-mono-num">
                        <Phone className="w-3 h-3 text-white/65" />
                        {patient.phone}
                      </span>
                    )}
                    <span className="capitalize">
                      {patient.sex}
                      {patient.dateOfBirth ? ` · DOB ${patient.dateOfBirth}` : ''}
                    </span>
                    {patient.bloodGroup && (
                      <span className="inline-flex items-center gap-0.5 font-bold text-rose-200">
                        <Droplets className="w-3 h-3" />
                        {patient.bloodGroup}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Scannable QR Code */}
              <PatientQrTile payload={qrPayload} size={compact ? 58 : 66} />
            </div>

            {/* INSURANCE / COVERAGE + ISSUED METADATA */}
            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-white/15 text-[11px]">
              <div className="min-w-0">
                <div className="text-[9px] uppercase tracking-[0.14em] text-white/60 font-semibold">
                  Coverage / Member No
                </div>
                <div className="font-semibold text-white truncate">
                  {patient.insurerName
                    ? `${patient.insurerName}${patient.insuranceMembershipNo ? ` · ${patient.insuranceMembershipNo}` : ''}`
                    : 'Private / Self-Pay Member'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[9px] uppercase tracking-[0.14em] text-white/60 font-semibold">
                  {patient.insuranceValidUntil ? 'Valid Thru' : 'Member Since'}
                </div>
                <div className="font-mono-num font-bold text-white">
                  {patient.insuranceValidUntil || patient.registrationDate || 'Active'}
                </div>
              </div>
            </div>

            {/* BARCODE IDENTIFICATION STRIP */}
            <div className="bg-white/95 rounded-xl px-3 py-1.5 flex items-center justify-between gap-3 shadow-inner">
              <div className="h-6 flex-1 min-w-0">
                <BarcodeStrip value={patient.patientNumber} height={24} />
              </div>
              <div className="font-mono-num text-[10px] font-bold text-slate-800 tracking-wider shrink-0">
                {patient.patientNumber}
              </div>
            </div>

            {/* CLINICAL ALLERGY ALERT STRIP (only when allergies exist) */}
            {hasAllergy && (
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/25 border border-rose-300/40 text-[11px] text-rose-100">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-200 shrink-0" />
                <span className="truncate">
                  <strong className="uppercase tracking-wide">Allergy:</strong> {patient.allergies}
                </span>
              </div>
            )}
          </div>
        ) : (
          /* CARD BACK FACE */
          <div className="relative z-10 space-y-3.5">
            {/* Classic Bank Magnetic Stripe */}
            <div className="-mx-5 mt-0.5 h-9 bg-slate-950/90 border-y border-white/10 flex items-center justify-between px-5">
              <span className="text-[9px] font-mono uppercase tracking-[0.2em] text-white/50">
                AUTHORIZED HEALTHCARE RECORD
              </span>
              <span className="text-[10px] font-mono-num font-bold text-white/80">
                {patient.patientNumber}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
              <div className="p-2.5 rounded-xl bg-white/10 border border-white/15 space-y-0.5">
                <div className="text-[9px] uppercase tracking-[0.14em] text-white/65 font-semibold">
                  Emergency Contact
                </div>
                <div className="font-bold text-white truncate">
                  {patient.emergencyContactName || 'Not specified'}
                </div>
                <div className="font-mono-num text-white/85">
                  {patient.emergencyContactPhone || '—'}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-white/10 border border-white/15 space-y-0.5">
                <div className="text-[9px] uppercase tracking-[0.14em] text-white/65 font-semibold">
                  Next of Kin / Address
                </div>
                <div className="font-bold text-white truncate">
                  {patient.nextOfKinName
                    ? `${patient.nextOfKinName}${patient.nextOfKinRelation ? ` (${patient.nextOfKinRelation})` : ''}`
                    : patient.address || 'On file'}
                </div>
                <div className="text-white/80 truncate">{patient.address || tenant.address || '—'}</div>
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-white/10 border border-white/15 space-y-1 text-[11px]">
              <div className="flex items-center gap-1.5 text-[9.5px] uppercase tracking-[0.14em] text-white/70 font-bold">
                <HeartPulse className="w-3.5 h-3.5 text-rose-300" />
                Clinical Safety Summary
              </div>
              <div className="text-white/90">
                <strong>Allergies:</strong> {patient.allergies || 'None reported'}
              </div>
              <div className="text-white/90">
                <strong>Chronic Conditions:</strong> {patient.chronicConditions || 'None reported'}
              </div>
            </div>

            <div className="bg-white/95 rounded-xl px-3 py-2 flex items-center justify-between gap-3">
              <div className="h-7 flex-1 min-w-0">
                <BarcodeStrip value={patient.patientNumber} height={28} />
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono-num text-[10px] font-extrabold text-slate-900">
                  {patient.patientNumber}
                </div>
                <div className="text-[9px] text-slate-500">
                  {tenant.phone || tenant.name}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Optional Clean Action Bar Below the Bank Card */}
      {actions && (
        <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}

export interface PatientCardModalProps {
  patient: PatientRecord;
  tenant: Pick<Tenant, 'id' | 'name' | 'logoUrl' | 'phone' | 'address' | 'businessType'>;
  onClose: () => void;
}

export function PatientCardModal({ patient, tenant, onClose }: PatientCardModalProps) {
  const [theme, setTheme] = useState<PatientCardTheme>(() => defaultThemeFor(tenant, patient));
  const [side, setSide] = useState<'front' | 'back'>('front');

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-modal-in my-auto">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#132B67] text-white flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Digital Patient Card
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                {patient.fullName} · {patient.patientNumber}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close patient card"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Card Finish & Flip Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 no-print">
            <div className="flex items-center gap-1.5">
              {(Object.keys(CARD_THEMES) as PatientCardTheme[]).map((key) => {
                const t = CARD_THEMES[key];
                const active = theme === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTheme(key)}
                    title={t.label}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                      active
                        ? 'border-[#132B67] dark:border-sky-400 bg-sky-50 dark:bg-sky-950/50 text-[#132B67] dark:text-sky-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${t.swatch}`} />
                    <span className="hidden sm:inline">{t.label.split(' ')[0]}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCw className="w-3.5 h-3.5" />
              {side === 'front' ? 'View Back' : 'View Front'}
            </button>
          </div>

          {/* Interactive Bank-Style Card Preview */}
          <BankStylePatientCard patient={patient} tenant={tenant} theme={theme} side={side} />

          {/* Modal Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 no-print">
            <p className="text-[11px] text-slate-500">
              QR & barcode identify this patient at registration, lab & dispensary desks.
            </p>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl shadow-xs"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Card
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
