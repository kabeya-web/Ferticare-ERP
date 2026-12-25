import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Headphones,
  LifeBuoy,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Save,
  Upload,
  X,
} from 'lucide-react';
import { updateTenantProfile } from '../lib/firestoreService';
import { compressImageToDataUrl, isSafeMediaUrl } from '../lib/format';
import type { PlatformSettings, Tenant } from '../types/erp';

interface ShopFooterProps {
  tenant: Tenant;
  platformSettings: PlatformSettings | null;
  canEdit: boolean;
  onRefresh: () => Promise<void> | void;
  onOpenSupportTickets?: () => void;
}

function getInitials(name: string): string {
  const parts = (name || 'FC').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'FC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export const ShopFooter: React.FC<ShopFooterProps> = ({
  tenant,
  platformSettings,
  canEdit,
  onRefresh,
  onOpenSupportTickets,
}) => {
  const [showEditModal, setShowEditModal] = useState(false);
  const [showSupportModal, setShowSupportModal] = useState(false);

  // Editable footer fields (scoped to each shop/tenant)
  const [name, setName] = useState(tenant.name || '');
  const [tagline, setTagline] = useState(tenant.tagline || '');
  const [phone, setPhone] = useState(tenant.phone || '');
  const [email, setEmail] = useState(tenant.email || '');
  const [address, setAddress] = useState(tenant.address || '');
  const [logoUrl, setLogoUrl] = useState(tenant.logoUrl || '');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setName(tenant.name || '');
    setTagline(tenant.tagline || '');
    setPhone(tenant.phone || '');
    setEmail(tenant.email || '');
    setAddress(tenant.address || '');
    setLogoUrl(tenant.logoUrl || '');
  }, [tenant]);

  const openEditor = () => {
    setName(tenant.name || '');
    setTagline(tenant.tagline || '');
    setPhone(tenant.phone || '');
    setEmail(tenant.email || '');
    setAddress(tenant.address || '');
    setLogoUrl(tenant.logoUrl || '');
    setErrorMsg(null);
    setShowEditModal(true);
  };

  const handleLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    setErrorMsg(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 360, 0.82);
      setLogoUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to upload logo image.');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const handleSaveFooter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    if (!name.trim()) {
      setErrorMsg('Shop name is required.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      await updateTenantProfile(tenant.id, {
        name: name.trim(),
        tagline: tagline.trim(),
        businessType: tenant.businessType || 'pharmacy',
        ownerName: tenant.ownerName || '',
        phone: phone.trim(),
        whatsappPhone: tenant.whatsappPhone ?? tenant.phone ?? '',
        email: email.trim(),
        website: tenant.website || '',
        address: address.trim(),
        region: tenant.region || '',
        district: tenant.district || '',
        openingHours: tenant.openingHours || '',
        fulfilmentMethod: tenant.fulfilmentMethod || 'both',
        showContactPublicly: tenant.showContactPublicly !== false,
        servicesOffered: tenant.servicesOffered || [],
        currency: tenant.currency || 'TZS',
        logoUrl: logoUrl.trim(),
        isPublicStorefront: Boolean(tenant.isPublicStorefront),
      });
      await onRefresh();
      setShowEditModal(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3200);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save footer details.');
    } finally {
      setSaving(false);
    }
  };

  const currentYear = new Date().getFullYear();
  const displayName = (tenant.name || 'FertiCare Shop').trim();
  const displayTagline = (tenant.tagline || '').trim();
  const hasLogo = isSafeMediaUrl(tenant.logoUrl);
  const platformName = platformSettings?.platformName || 'FertiCare ERP';
  const supportPhone = platformSettings?.supportPhone || '+255 678 704 906';
  const supportEmail = platformSettings?.supportEmail || 'support@ferticare-erp.com';
  const supportWebsite = platformSettings?.website || '';

  return (
    <>
      <footer className="mt-10 no-print rounded-2xl overflow-hidden bg-[#142B66] text-white shadow-[0_14px_32px_-16px_rgba(15,37,87,0.55)] border border-[#1E3A8A]/60">
        {/* Signature Base44 Cyan-to-Crimson Top Accent Line */}
        <div className="h-[3.5px] w-full bg-[linear-gradient(90deg,#00A8E8_0%,#0EA5E9_22%,#2563EB_48%,#7C2D52_74%,#DC2626_100%)]" />

        {/* Upper Content Row */}
        <div className="px-6 sm:px-8 py-6 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          {/* Left: Shop Logo Badge + Name + Tagline + Developer Support / Edit */}
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0 p-1.5 shadow-inner">
              {hasLogo ? (
                <img
                  src={tenant.logoUrl}
                  alt={displayName}
                  className="w-full h-full rounded-full object-cover bg-white"
                />
              ) : (
                <div className="w-full h-full rounded-full bg-gradient-to-br from-sky-400 to-blue-700 flex items-center justify-center text-sm font-extrabold text-white tracking-wide">
                  {getInitials(displayName)}
                </div>
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <div className="text-sm sm:text-base font-extrabold uppercase tracking-wide text-white leading-tight truncate">
                {displayName}
              </div>
              {displayTagline ? (
                <p className="text-xs sm:text-[13px] text-slate-300/85 leading-snug max-w-xl">
                  {displayTagline}
                </p>
              ) : canEdit ? (
                <p className="text-xs text-slate-400 italic">
                  Add your shop tagline in Edit Footer
                </p>
              ) : null}

              <div className="pt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSupportModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/12 hover:bg-white/20 border border-white/15 text-[11px] font-bold uppercase tracking-wider text-white transition-colors"
                >
                  DEVELOPER SUPPORT
                </button>

                {canEdit && (
                  <button
                    type="button"
                    onClick={openEditor}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-400/15 hover:bg-sky-400/25 border border-sky-300/25 text-[11px] font-semibold text-sky-200 hover:text-white transition-colors"
                    title="Edit your shop footer details"
                  >
                    <Pencil className="w-3 h-3" />
                    Edit Footer
                  </button>
                )}

                {savedNotice && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Footer updated
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right: Contact Details Column */}
          <div className="space-y-2.5 text-xs sm:text-[13px] text-slate-200/95 md:min-w-[260px]">
            <div className="flex items-center gap-2.5">
              <Phone className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="font-mono-num">
                {tenant.phone?.trim() || (canEdit ? 'Add phone number' : '—')}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <Mail className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="break-all">
                {tenant.email?.trim() || (canEdit ? 'Add email address' : '—')}
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <span>
                {tenant.address?.trim() || (canEdit ? 'Add shop location' : '—')}
              </span>
            </div>
          </div>
        </div>

        {/* Bottom Legal & Platform Credit Bar */}
        <div className="px-6 sm:px-8 py-3.5 border-t border-white/10 bg-[#102354]/65 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px] sm:text-xs text-slate-300/75">
          <div>
            &copy; {currentYear} {displayName.toUpperCase()}. All rights reserved.
          </div>
          <div className="font-medium text-slate-300/80">
            {platformName} &middot; Powered by KABEYA
          </div>
        </div>
      </footer>

      {/* EDIT FOOTER MODAL (Every shop owner edits their own shop footer) */}
      {showEditModal && canEdit && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4 overflow-y-auto no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Edit Shop Footer &amp; Brand Identity
                </h2>
                <p className="text-xs text-slate-500">
                  Changes apply across your shop&apos;s footer, header, receipts, and storefront.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFooter} className="p-6 space-y-5">
              {/* Live Mini Footer Preview */}
              <div className="rounded-xl overflow-hidden bg-[#142B66] text-white border border-[#1E3A8A]/60">
                <div className="h-[3px] w-full bg-[linear-gradient(90deg,#00A8E8_0%,#0EA5E9_22%,#2563EB_48%,#7C2D52_74%,#DC2626_100%)]" />
                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 p-1 flex items-center justify-center shrink-0">
                      {isSafeMediaUrl(logoUrl) ? (
                        <img
                          src={logoUrl}
                          alt="Preview"
                          className="w-full h-full rounded-full object-cover bg-white"
                        />
                      ) : (
                        <div className="w-full h-full rounded-full bg-sky-500 flex items-center justify-center text-xs font-bold">
                          {getInitials(name || displayName)}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold uppercase tracking-wide truncate">
                        {(name || displayName).toUpperCase()}
                      </div>
                      <div className="text-[11px] text-slate-300/85 truncate">
                        {tagline || 'Your shop tagline appears here'}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1 text-[11px] text-slate-200/90 shrink-0">
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3 h-3 text-sky-400" />
                      <span>{phone || '+255 ...'}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Mail className="w-3 h-3 text-sky-400" />
                      <span>{email || 'email@shop.com'}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3 h-3 text-sky-400" />
                      <span>{address || 'Shop address'}</span>
                    </div>
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200">
                  {errorMsg}
                </div>
              )}

              {/* Logo Upload */}
              <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="w-12 h-12 rounded-xl bg-[#142B66] p-1.5 flex items-center justify-center shrink-0">
                  {isSafeMediaUrl(logoUrl) ? (
                    <img
                      src={logoUrl}
                      alt="Shop logo"
                      className="w-full h-full rounded-full object-cover bg-white"
                    />
                  ) : (
                    <span className="text-xs font-extrabold text-white">
                      {getInitials(name || displayName)}
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-[180px] space-y-1">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Shop Logo
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingLogo ? 'Uploading...' : 'Upload Logo'}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingLogo}
                        onChange={handleLogoFile}
                        className="hidden"
                      />
                    </label>
                    {logoUrl && (
                      <button
                        type="button"
                        onClick={() => setLogoUrl('')}
                        className="px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Shop / Clinic Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. TABASAMU FERTILITY CARE"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tagline / Subtitle
                  </label>
                  <input
                    type="text"
                    maxLength={180}
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder="e.g. Compassionate fertility care, every step of the way"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+255 678 704 906"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    maxLength={120}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="contact@yourshop.com"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Physical Address / Location
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. Makumbusho Stand - Dar es Salaam, Tanzania"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setShowEditModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingLogo}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-xl"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save Footer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DEVELOPER SUPPORT MODAL */}
      {showSupportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full shadow-2xl overflow-hidden animate-modal-in">
            <div className="px-5 py-4 bg-[#142B66] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Headphones className="w-5 h-5 text-sky-400" />
                <div>
                  <h3 className="text-sm font-bold">Developer &amp; Platform Support</h3>
                  <p className="text-[11px] text-sky-200">{platformName} · Powered by KABEYA</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                className="text-white/70 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-slate-700 dark:text-slate-300">
              <p className="leading-relaxed">
                Need help with data migration, SMS configuration, subscription activation, or technical issues? Reach out to the {platformName} engineering &amp; support team directly:
              </p>
              <div className="space-y-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-2.5">
                  <Phone className="w-4 h-4 text-[#132B67] dark:text-sky-400 shrink-0" />
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-white">
                    {supportPhone}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Mail className="w-4 h-4 text-[#132B67] dark:text-sky-400 shrink-0" />
                  <span className="font-semibold text-slate-900 dark:text-white break-all">
                    {supportEmail}
                  </span>
                </div>
                {supportWebsite && (
                  <div className="flex items-center gap-2.5">
                    <Globe className="w-4 h-4 text-[#132B67] dark:text-sky-400 shrink-0" />
                    <span className="font-semibold text-slate-900 dark:text-white break-all">
                      {supportWebsite}
                    </span>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                {onOpenSupportTickets && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowSupportModal(false);
                      onOpenSupportTickets();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                  >
                    <LifeBuoy className="w-3.5 h-3.5" />
                    Open Support Tickets
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSupportModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
