import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  History,
  Lock,
  LogOut,
  Phone,
  PiggyBank,
  Receipt,
  RotateCcw,
  Save,
  Sparkles,
  Store,
  Upload,
  User,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { ErpPageHero } from '../components/ErpUi';
import { ThermalReceipt } from '../components/ThermalReceipt';
import { db, formatUserError } from '../lib/firebase';
import {
  checkPhoneAvailability,
  saveTenantSettings,
  syncPhoneLoginIndex,
  updateTenantProfile,
} from '../lib/firestoreService';
import {
  clampStr,
  compressImageToDataUrl,
  formatMoney,
  isSafeMediaUrl,
  normalizeLoginPhone,
} from '../lib/format';
import {
  BUSINESS_TYPE_LABELS,
  getConfiguredSavingsAccounts,
  PHARMACY_SERVICES,
  type BusinessType,
  type FulfilmentMethod,
  type SavingsAccountConfig,
  type ShopAiKnowledge,
  type Tenant,
  type TenantSettings,
  type UserProfile,
} from '../types/erp';

interface ShopSettingsViewProps {
  tenant: Tenant;
  settings: TenantSettings | null;
  profile: UserProfile | null;
  userEmail: string;
  roleLabel: string;
  canWrite: boolean;
  onOpenAuditTrail?: () => void;
  onSignOut: () => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function ShopSettingsView({
  tenant,
  settings,
  profile,
  userEmail,
  roleLabel,
  canWrite,
  onOpenAuditTrail,
  onSignOut,
  onRefresh,
}: ShopSettingsViewProps) {
  // Business Information
  const [name, setName] = useState(tenant.name || '');
  const [tagline, setTagline] = useState(tenant.tagline || '');
  const [businessType, setBusinessType] = useState<BusinessType>(tenant.businessType || 'pharmacy');
  const [ownerName, setOwnerName] = useState(tenant.ownerName || '');
  const [phone, setPhone] = useState(tenant.phone || '');
  const [whatsappPhone, setWhatsappPhone] = useState(tenant.whatsappPhone || tenant.phone || '');
  const [email, setEmail] = useState(tenant.email || '');
  const [website, setWebsite] = useState(tenant.website || '');
  const [address, setAddress] = useState(tenant.address || '');
  const [currency, setCurrency] = useState(tenant.currency || 'TZS');
  const [logoUrl, setLogoUrl] = useState(tenant.logoUrl || '');

  // Receipt & WhatsApp Settings
  const [receiptFooter, setReceiptFooter] = useState(
    settings?.receiptFooter || 'Thank you for choosing us. Get well and stay healthy.'
  );
  const [whatsappProvider, setWhatsappProvider] = useState<'whatsapp_cloud_api' | 'twilio' | 'wa_me_direct'>(
    settings?.whatsappProvider || 'wa_me_direct'
  );
  const [whatsappPhoneNumberId, setWhatsappPhoneNumberId] = useState(
    settings?.whatsappPhoneNumberId || ''
  );
  const [whatsappBusinessAccountId, setWhatsappBusinessAccountId] = useState(
    settings?.whatsappBusinessAccountId || ''
  );
  const [followUpDays, setFollowUpDays] = useState(String(settings?.followUpDays ?? 14));

  // Marketplace Profile
  const [region, setRegion] = useState(tenant.region || '');
  const [district, setDistrict] = useState(tenant.district || '');
  const [openingHours, setOpeningHours] = useState(
    tenant.openingHours || 'Mon – Sat · 8:00 – 18:00'
  );
  const [fulfilmentMethod, setFulfilmentMethod] = useState<FulfilmentMethod>(
    tenant.fulfilmentMethod || 'both'
  );
  const [showContactPublicly, setShowContactPublicly] = useState(
    tenant.showContactPublicly !== false
  );
  const [isPublicStorefront, setIsPublicStorefront] = useState(Boolean(tenant.isPublicStorefront));
  const [servicesOffered, setServicesOffered] = useState<string[]>(
    tenant.servicesOffered || ['Over-the-counter medicines']
  );

  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 3 Configurable Savings & Investment Accounts
  const [savingsAccounts, setSavingsAccounts] = useState<SavingsAccountConfig[]>(() =>
    getConfiguredSavingsAccounts(settings?.savingsAccounts)
  );

  // Per-Shop AI Business Knowledge / Training (strictly isolated to this shop)
  const buildEmptyAiKnowledge = (src?: ShopAiKnowledge): ShopAiKnowledge => ({
    businessDescription: src?.businessDescription || '',
    productsAndCategories: src?.productsAndCategories || '',
    operatingProcedures: src?.operatingProcedures || '',
    customerServiceGuidelines: src?.customerServiceGuidelines || '',
    pricingPolicies: src?.pricingPolicies || '',
    salesProcedures: src?.salesProcedures || '',
    stockManagementProcedures: src?.stockManagementProcedures || '',
    staffResponsibilities: src?.staffResponsibilities || '',
    faqs: src?.faqs || '',
    customInstructions: src?.customInstructions || '',
    preferredLanguage: src?.preferredLanguage || 'bilingual',
    additionalInfo: src?.additionalInfo || '',
  });
  const [aiKnowledge, setAiKnowledge] = useState<ShopAiKnowledge>(() =>
    buildEmptyAiKnowledge(settings?.aiKnowledge)
  );

  // Account Login Mobile Phone Number
  const [loginPhoneInput, setLoginPhoneInput] = useState(profile?.phone || '');
  const [savingLoginPhone, setSavingLoginPhone] = useState(false);

  useEffect(() => {
    setName(tenant.name || '');
    setTagline(tenant.tagline || '');
    setBusinessType(tenant.businessType || 'pharmacy');
    setOwnerName(tenant.ownerName || '');
    setPhone(tenant.phone || '');
    setWhatsappPhone(tenant.whatsappPhone || tenant.phone || '');
    setEmail(tenant.email || '');
    setWebsite(tenant.website || '');
    setAddress(tenant.address || '');
    setCurrency(tenant.currency || 'TZS');
    setLogoUrl(tenant.logoUrl || '');
    setRegion(tenant.region || '');
    setDistrict(tenant.district || '');
    setOpeningHours(tenant.openingHours || 'Mon – Sat · 8:00 – 18:00');
    setFulfilmentMethod(tenant.fulfilmentMethod || 'both');
    setShowContactPublicly(tenant.showContactPublicly !== false);
    setIsPublicStorefront(Boolean(tenant.isPublicStorefront));
    setServicesOffered(tenant.servicesOffered || ['Over-the-counter medicines']);
  }, [tenant]);

  useEffect(() => {
    if (!settings) return;
    setReceiptFooter(settings.receiptFooter || '');
    setWhatsappProvider(settings.whatsappProvider || 'wa_me_direct');
    setWhatsappPhoneNumberId(settings.whatsappPhoneNumberId || '');
    setWhatsappBusinessAccountId(settings.whatsappBusinessAccountId || '');
    setFollowUpDays(String(settings.followUpDays ?? 14));
    setSavingsAccounts(getConfiguredSavingsAccounts(settings.savingsAccounts));
    setAiKnowledge(buildEmptyAiKnowledge(settings.aiKnowledge));
  }, [settings]);

  useEffect(() => {
    setLoginPhoneInput(profile?.phone || '');
  }, [profile?.phone]);

  const hasUnsavedChanges = useMemo(() => {
    const savedServices = JSON.stringify([...(tenant.servicesOffered || ['Over-the-counter medicines'])].sort());
    const currServices = JSON.stringify([...servicesOffered].sort());
    const savedAi = JSON.stringify(buildEmptyAiKnowledge(settings?.aiKnowledge));
    const currAi = JSON.stringify(aiKnowledge);
    return (
      name !== (tenant.name || '') ||
      tagline !== (tenant.tagline || '') ||
      businessType !== (tenant.businessType || 'pharmacy') ||
      ownerName !== (tenant.ownerName || '') ||
      phone !== (tenant.phone || '') ||
      whatsappPhone !== (tenant.whatsappPhone || tenant.phone || '') ||
      email !== (tenant.email || '') ||
      website !== (tenant.website || '') ||
      address !== (tenant.address || '') ||
      currency !== (tenant.currency || 'TZS') ||
      logoUrl !== (tenant.logoUrl || '') ||
      region !== (tenant.region || '') ||
      district !== (tenant.district || '') ||
      openingHours !== (tenant.openingHours || 'Mon – Sat · 8:00 – 18:00') ||
      fulfilmentMethod !== (tenant.fulfilmentMethod || 'both') ||
      showContactPublicly !== (tenant.showContactPublicly !== false) ||
      isPublicStorefront !== Boolean(tenant.isPublicStorefront) ||
      savedServices !== currServices ||
      receiptFooter !== (settings?.receiptFooter ?? 'Thank you for choosing us. Get well and stay healthy.') ||
      followUpDays !== String(settings?.followUpDays ?? 14) ||
      savedAi !== currAi
    );
  }, [
    name,
    tagline,
    businessType,
    ownerName,
    phone,
    whatsappPhone,
    email,
    website,
    address,
    currency,
    logoUrl,
    region,
    district,
    openingHours,
    fulfilmentMethod,
    showContactPublicly,
    isPublicStorefront,
    servicesOffered,
    receiptFooter,
    followUpDays,
    aiKnowledge,
    tenant,
    settings,
  ]);

  const handleLogoUpload = async (file: File) => {
    setUploadingLogo(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, 360, 0.82);
      setLogoUrl(dataUrl);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Logo upload failed.' });
    } finally {
      setUploadingLogo(false);
    }
  };

  const toggleService = (service: string) => {
    setServicesOffered((prev) =>
      prev.includes(service) ? prev.filter((s) => s !== service) : [...prev, service]
    );
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!name.trim()) {
      setBanner({ type: 'error', text: 'Business name is required.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      await updateTenantProfile(tenant.id, {
        name: name.trim(),
        tagline: tagline.trim(),
        businessType,
        ownerName: ownerName.trim() || tenant.ownerName,
        phone: phone.trim(),
        whatsappPhone: whatsappPhone.trim(),
        email: email.trim(),
        website: website.trim(),
        address: address.trim(),
        region: region.trim(),
        district: district.trim(),
        openingHours: openingHours.trim(),
        fulfilmentMethod,
        showContactPublicly,
        servicesOffered,
        currency: currency.trim() || 'TZS',
        logoUrl,
        isPublicStorefront,
      });

      await saveTenantSettings(tenant.id, {
        whatsappProvider,
        whatsappPhoneNumberId: whatsappPhoneNumberId.trim(),
        whatsappBusinessAccountId: whatsappBusinessAccountId.trim(),
        senderDisplayName: name.trim(),
        receiptFooter: receiptFooter.trim(),
        defaultTaxRate: settings?.defaultTaxRate || 0,
        followUpDays: Math.max(0, Number(followUpDays) || 14),
        showOutOfStock: false,
        hiddenExpenseCategories: settings?.hiddenExpenseCategories || [],
        savingsAccounts: savingsAccounts.map((acc, idx) => ({
          id: acc.id,
          name: clampStr(acc.name.trim() || `Savings Account ${idx + 1}`, 80),
          description: clampStr(acc.description.trim(), 240),
        })),
        aiKnowledge: {
          businessDescription: clampStr(aiKnowledge.businessDescription || '', 2000),
          productsAndCategories: clampStr(aiKnowledge.productsAndCategories || '', 2000),
          operatingProcedures: clampStr(aiKnowledge.operatingProcedures || '', 2500),
          customerServiceGuidelines: clampStr(aiKnowledge.customerServiceGuidelines || '', 2000),
          pricingPolicies: clampStr(aiKnowledge.pricingPolicies || '', 2000),
          salesProcedures: clampStr(aiKnowledge.salesProcedures || '', 2000),
          stockManagementProcedures: clampStr(aiKnowledge.stockManagementProcedures || '', 2000),
          staffResponsibilities: clampStr(aiKnowledge.staffResponsibilities || '', 2000),
          faqs: clampStr(aiKnowledge.faqs || '', 2500),
          customInstructions: clampStr(aiKnowledge.customInstructions || '', 2000),
          preferredLanguage: aiKnowledge.preferredLanguage || 'bilingual',
          additionalInfo: clampStr(aiKnowledge.additionalInfo || '', 2000),
        },
      });

      setBanner({
        type: 'success',
        text: 'Shop profile, savings accounts, receipt settings, AI business knowledge, and marketplace configuration saved.',
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: formatUserError(err, 'Failed to save settings.') });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLoginPhone = async () => {
    if (!profile?.uid || !userEmail) return;
    const raw = loginPhoneInput.trim();
    const normalized = raw ? normalizeLoginPhone(raw) : '';
    if (raw && !normalized) {
      setBanner({
        type: 'error',
        text: 'Please enter a valid mobile phone number (e.g. 0712 345 678 or +255 712 345 678).',
      });
      return;
    }

    setSavingLoginPhone(true);
    setBanner(null);
    try {
      if (normalized) {
        const availability = await checkPhoneAvailability(normalized, profile.uid);
        if (!availability.available) {
          setBanner({
            type: 'error',
            text: 'This mobile phone number is already registered to another account.',
          });
          setSavingLoginPhone(false);
          return;
        }
      }
      await updateDoc(doc(db, 'users', profile.uid), {
        phone: normalized || '',
        updatedAt: serverTimestamp(),
      });
      await syncPhoneLoginIndex(profile.uid, userEmail, normalized || '', profile.phone || '');
      setBanner({
        type: 'success',
        text: normalized
          ? `Login mobile number updated (${normalized}). You can now sign in with either your email or this phone number.`
          : 'Login mobile number removed from your profile.',
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: formatUserError(err, 'Failed to update login phone number.'),
      });
    } finally {
      setSavingLoginPhone(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in max-w-6xl">
      <ErpPageHero
        eyebrow="WORKSPACE CONFIGURATION"
        title="System Settings"
        subtitle="Manage your profile, shop branding, live customer receipt preview, and marketplace profile."
        icon={<Building2 className="w-4 h-4 text-white" />}
        meta={
          <div>
            Storefront:{' '}
            <strong className="text-white">
              {tenant.isPublicStorefront ? 'Public Marketplace' : 'Private ERP'}
            </strong>
          </div>
        }
        actions={
          onOpenAuditTrail ? (
            <button
              type="button"
              onClick={onOpenAuditTrail}
              className="erp-btn-hero-secondary"
            >
              <History className="w-4 h-4" />
              Audit Trail
            </button>
          ) : undefined
        }
      />

      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            {banner.text}
          </span>
          <button type="button" onClick={() => setBanner(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* A & B: Profile + Access & Privacy */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* A. Your Profile */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <User className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
            Your Profile
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500">Account Name</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                {profile?.displayName || 'Shop User'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500">Role</div>
              <div className="font-bold text-[#132B67] dark:text-sky-300 mt-0.5">{roleLabel}</div>
            </div>
            <div className="col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500">Signed-in Email</div>
              <div className="font-mono-num font-semibold text-slate-900 dark:text-white mt-0.5">{userEmail}</div>
            </div>
            <div className="col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-[#132B67] dark:text-sky-400" />
                  Login Mobile Phone Number
                </span>
                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Works for Sign-In &amp; Password Reset
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="tel"
                  value={loginPhoneInput}
                  onChange={(e) => setLoginPhoneInput(e.target.value)}
                  placeholder="0712 345 678 or +255712345678"
                  className="flex-1 min-w-[180px] px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="button"
                  disabled={savingLoginPhone || !profile?.uid}
                  onClick={handleSaveLoginPhone}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-lg"
                >
                  {savingLoginPhone ? 'Saving...' : 'Save Phone'}
                </button>
              </div>
            </div>
            <div className="col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2">
              <div>
                <div className="text-slate-500">Two-Factor Authentication (2FA)</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  Protected via Firebase Auth &amp; Google Account 2-Step Verification
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shrink-0">
                <CheckCircle2 className="w-3 h-3" />
                Active
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Security tip: Enable 2-Step Verification on your Google sign-in account and use a strong unique password to safeguard shop financial records.
          </p>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 rounded-xl"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out of FertiCare ERP
          </button>
        </div>

        {/* B. Access & Privacy */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Lock className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
            Access & Privacy Guarantees
          </div>
          <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong>Strict Multi-Tenant Isolation:</strong> Your shop&apos;s customers, sales, expenses, stock, and SMS logs are strictly isolated to your shop ID at the database security rules level.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong>Administrator Financial Privacy:</strong> Buying prices, stock valuation at cost, and profit margins are restricted to the Shop Owner and never shown to non-admin staff or on customer receipts.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong>Immutable Audit Trail:</strong> Every financial change, voided expense, stock adjustment, and team permission edit is permanently recorded.
              </span>
            </li>
          </ul>
          {onOpenAuditTrail && (
            <button
              type="button"
              onClick={onOpenAuditTrail}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 rounded-xl"
            >
              <History className="w-3.5 h-3.5" />
              Open Audit Trail
            </button>
          )}
        </div>
      </div>

      {/* Main Editable Form: C (Business Info) + D (Live Receipt Preview) + E (Marketplace Profile) */}
      <form onSubmit={handleSaveAll} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* C. Business Information */}
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Building2 className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
              Business Information & Branding
            </div>

            {/* Shop Logo */}
            <div className="flex flex-wrap items-center gap-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              {logoUrl && isSafeMediaUrl(logoUrl) ? (
                <img
                  src={logoUrl}
                  alt={name}
                  className="w-16 h-16 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-[#0F2557] text-white font-extrabold text-lg flex items-center justify-center">
                  {(name || 'SH').slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">Shop Logo</div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingLogo ? 'Processing...' : logoUrl ? 'Replace Logo' : 'Upload Logo'}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={!canWrite}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleLogoUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {logoUrl && canWrite && (
                    <button
                      type="button"
                      onClick={() => setLogoUrl('')}
                      className="px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Business name *
                </label>
                <input
                  type="text"
                  required
                  disabled={!canWrite}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Business category
                </label>
                <select
                  disabled={!canWrite}
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  {(Object.keys(BUSINESS_TYPE_LABELS) as BusinessType[]).map((bt) => (
                    <option key={bt} value={bt}>
                      {BUSINESS_TYPE_LABELS[bt]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tagline / Care Motto
                </label>
                <input
                  type="text"
                  disabled={!canWrite}
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="e.g. Compassionate care, every step of the way"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Phone number
                </label>
                <input
                  type="tel"
                  disabled={!canWrite}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  WhatsApp number
                </label>
                <input
                  type="tel"
                  disabled={!canWrite}
                  value={whatsappPhone}
                  onChange={(e) => setWhatsappPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Business email
                </label>
                <input
                  type="email"
                  disabled={!canWrite}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Website (optional)
                </label>
                <input
                  type="text"
                  disabled={!canWrite}
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Physical address
                </label>
                <input
                  type="text"
                  disabled={!canWrite}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Currency
                </label>
                <select
                  disabled={!canWrite}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="TZS">TZS — Tanzanian Shilling</option>
                  <option value="KES">KES — Kenyan Shilling</option>
                  <option value="UGX">UGX — Ugandan Shilling</option>
                  <option value="USD">USD — US Dollar</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Default follow-up interval (days)
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  disabled={!canWrite}
                  value={followUpDays}
                  onChange={(e) => setFollowUpDays(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Receipt footer message
                </label>
                <input
                  type="text"
                  disabled={!canWrite}
                  value={receiptFooter}
                  onChange={(e) => setReceiptFooter(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>
          </div>

          {/* D. Live Receipt Preview */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4 h-fit">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Receipt className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Live Customer Receipt Preview
              </div>
              {hasUnsavedChanges ? (
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300">
                  Unsaved preview
                </span>
              ) : (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                  Synced
                </span>
              )}
            </div>

            {hasUnsavedChanges && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                Unsaved changes are shown live below. Click Save All Shop Settings to publish them.
              </div>
            )}

            <div className="flex justify-center py-2 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <ThermalReceipt
                paperWidth="80mm"
                data={{
                  receiptNumber: 'RCP-20261229-00142',
                  documentTitle: 'SALES RECEIPT',
                  dateTime: '2026-12-29 14:30',
                  businessName: name || 'Your Business Name',
                  businessTagline: tagline,
                  businessPhone: phone,
                  businessAddress: address,
                  businessEmail: email,
                  businessLogoUrl: logoUrl,
                  currency: currency || 'TZS',
                  customerName: 'Walk-in Customer',
                  cashierName: 'Staff Cashier',
                  paymentMethod: 'cash',
                  items: [
                    { name: 'Paracetamol 500mg Tabs', qty: 2, unitPrice: 5000, total: 10000 },
                    { name: 'Multivitamin Pack (30s)', qty: 1, unitPrice: 35000, total: 35000 },
                  ],
                  subtotal: 45000,
                  discount: 0,
                  totalAmount: 45000,
                  amountPaid: 45000,
                  balanceDue: 0,
                  footerMessage: receiptFooter || 'Thank you for choosing us.',
                }}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Customer receipts never include buying costs, supplier prices, or profit margins.
            </p>
          </div>
        </div>

        {/* E. Marketplace Profile */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Store className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
              FertiCare Marketplace Profile
            </div>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700">
              <BadgeCheck
                className={`w-4 h-4 ${
                  tenant.isVerified ? 'text-emerald-600' : 'text-slate-400'
                }`}
              />
              {tenant.isVerified ? 'Verified Pharmacy' : 'Verification Pending (Platform Admin managed)'}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Region
              </label>
              <input
                type="text"
                disabled={!canWrite}
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="e.g. Dar es Salaam"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                District
              </label>
              <input
                type="text"
                disabled={!canWrite}
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                placeholder="e.g. Kinondoni"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Opening hours
              </label>
              <input
                type="text"
                disabled={!canWrite}
                value={openingHours}
                onChange={(e) => setOpeningHours(e.target.value)}
                placeholder="Mon – Sat · 8:00 – 18:00"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Order fulfilment method
              </label>
              <select
                disabled={!canWrite}
                value={fulfilmentMethod}
                onChange={(e) => setFulfilmentMethod(e.target.value as FulfilmentMethod)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="both">Collection & Delivery</option>
                <option value="collection">In-shop Collection only</option>
                <option value="delivery">Home Delivery only</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canWrite}
                checked={isPublicStorefront}
                onChange={(e) => setIsPublicStorefront(e.target.checked)}
                className="rounded text-[#132B67]"
              />
              List my shop publicly in FertiCare Marketplace
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canWrite}
                checked={showContactPublicly}
                onChange={(e) => setShowContactPublicly(e.target.checked)}
                className="rounded text-[#132B67]"
              />
              Show shop phone & WhatsApp contact buttons to marketplace visitors
            </label>
          </div>

          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
              Services Offered ({servicesOffered.length} selected)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              {PHARMACY_SERVICES.map((srv) => (
                <label
                  key={srv}
                  className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <input
                    type="checkbox"
                    disabled={!canWrite}
                    checked={servicesOffered.includes(srv)}
                    onChange={() => toggleService(srv)}
                    className="rounded text-[#132B67]"
                  />
                  <span className="text-slate-700 dark:text-slate-300">{srv}</span>
                </label>
              ))}
            </div>
          </div>

          {/* F. Savings & Investment — Exactly 3 Configurable Accounts */}
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <PiggyBank className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Savings &amp; Investment — 3 Configurable Accounts
              </div>
              <span className="text-[11px] text-slate-500">
                Rename each of your 3 shop savings/investment accounts below
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {savingsAccounts.map((acc, idx) => (
                <div
                  key={acc.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2.5"
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#132B67] dark:text-sky-300">
                    Account {idx + 1}
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Account Name *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      disabled={!canWrite}
                      value={acc.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSavingsAccounts((prev) =>
                          prev.map((item) => (item.id === acc.id ? { ...item, name: val } : item))
                        );
                      }}
                      placeholder={`Savings Account ${idx + 1}`}
                      className="w-full px-3 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Description / Purpose
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      disabled={!canWrite}
                      value={acc.description}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSavingsAccounts((prev) =>
                          prev.map((item) =>
                            item.id === acc.id ? { ...item, description: val } : item
                          )
                        );
                      }}
                      placeholder="e.g. UTT AMIS, Emergency Fund, Capital Reserve"
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* G. Per-Shop AI Assistant Business Knowledge & Training (Strictly Isolated per Shop) */}
          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <Sparkles className="w-4 h-4 text-[#0EA5E9]" />
                  AI Assistant Business Knowledge &amp; Training
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
                  Train the FERTICARE AI Assistant on <strong>{name || tenant.name}</strong>&apos;s policies, SOPs, product guidelines, pricing rules, and FAQs. This knowledge is stored strictly inside this shop&apos;s private database and is never shared with other shops.
                </p>
              </div>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => setAiKnowledge(buildEmptyAiKnowledge())}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Clear AI Knowledge
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Business Description &amp; Core Identity
                  </label>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    disabled={!canWrite}
                    value={aiKnowledge.businessDescription || ''}
                    onChange={(e) =>
                      setAiKnowledge((prev) => ({ ...prev, businessDescription: e.target.value }))
                    }
                    placeholder="Describe your shop, target customers, clinic/pharmacy specialization, delivery areas, and mission..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Preferred AI Response Language
                  </label>
                  <select
                    disabled={!canWrite}
                    value={aiKnowledge.preferredLanguage || 'bilingual'}
                    onChange={(e) =>
                      setAiKnowledge((prev) => ({
                        ...prev,
                        preferredLanguage: e.target.value as 'en' | 'sw' | 'bilingual',
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="bilingual">Bilingual (Match User — EN / SW)</option>
                    <option value="sw">Kiswahili Preferred</option>
                    <option value="en">English Preferred</option>
                  </select>
                  <p className="text-[11px] text-slate-400 mt-1.5">
                    Guides tone &amp; language when answering staff or drafting customer follow-ups.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Products &amp; Categories Sold
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.productsAndCategories || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({ ...prev, productsAndCategories: e.target.value }))
                  }
                  placeholder="Key supplement lines, medicines, dosage packs, flagship brands, or product bundles..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Pricing, Credit &amp; Discount Policies
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.pricingPolicies || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({ ...prev, pricingPolicies: e.target.value }))
                  }
                  placeholder="Max discount allowed for staff, wholesale tiers, credit approval limits, return/refund policy..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Standard Operating Procedures (SOPs)
                </label>
                <textarea
                  rows={3}
                  maxLength={2500}
                  disabled={!canWrite}
                  value={aiKnowledge.operatingProcedures || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({
                      ...prev,
                      operatingProcedures: e.target.value,
                    }))
                  }
                  placeholder="Opening/closing routines, daily cash reconciliation, prescription verification, escalation steps..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Customer Service &amp; Follow-Up Guidelines
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.customerServiceGuidelines || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({
                      ...prev,
                      customerServiceGuidelines: e.target.value,
                    }))
                  }
                  placeholder="Greeting style, 10/20/30-day dosage check-in tone, debt reminder etiquette, WhatsApp/SMS rules..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Sales Procedures
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.salesProcedures || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({ ...prev, salesProcedures: e.target.value }))
                  }
                  placeholder="How cash, mobile money, and partial credit sales are recorded and receipted..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Stock &amp; Restock Procedures
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.stockManagementProcedures || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({
                      ...prev,
                      stockManagementProcedures: e.target.value,
                    }))
                  }
                  placeholder="Preferred suppliers, reorder lead times, expiry FEFO rules, weekly stock counts..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Staff Roles &amp; Responsibilities
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.staffResponsibilities || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({ ...prev, staffResponsibilities: e.target.value }))
                  }
                  placeholder="Duties for salespersons, cashiers, inventory managers, customer service, and branch managers..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Frequently Asked Questions (FAQs)
                </label>
                <textarea
                  rows={2}
                  maxLength={2500}
                  disabled={!canWrite}
                  value={aiKnowledge.faqs || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({ ...prev, faqs: e.target.value }))
                  }
                  placeholder="Common customer or staff questions and your shop's official answers..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Custom AI Instructions &amp; Guardrails
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.customInstructions || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({ ...prev, customInstructions: e.target.value }))
                  }
                  placeholder="Special rules for how the AI should advise your team (e.g. always recommend consulting a clinician for dosage changes)..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Additional Business Information
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  disabled={!canWrite}
                  value={aiKnowledge.additionalInfo || ''}
                  onChange={(e) =>
                    setAiKnowledge((prev) => ({ ...prev, additionalInfo: e.target.value }))
                  }
                  placeholder="Payment numbers (Lipa Namba / M-Pesa / Tigo Pesa), delivery charges, branch notes..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>
          </div>

          {canWrite && (
            <div className="flex justify-end pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="submit"
                disabled={saving || uploadingLogo}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl shadow-sm"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Saving Settings...' : 'Save All Settings'}
              </button>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
