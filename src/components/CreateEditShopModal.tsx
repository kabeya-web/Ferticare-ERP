import React, { useEffect, useState } from 'react';
import { Building2, Loader2, MapPin, ShieldCheck, X } from 'lucide-react';
import { createTenantShop, updateTenantProfile } from '../lib/firestoreService';
import { INDUSTRY_PROFILES } from '../lib/industryModules';
import type { BusinessType, Tenant } from '../types/erp';

interface CreateEditShopModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialTenant?: Tenant | null;
  defaultOwnerName: string;
  defaultEmail: string;
  defaultPhone: string;
  onClose: () => void;
  onSaved: (tenantId: string, created: boolean) => Promise<void> | void;
}

const BUSINESS_TYPES: BusinessType[] = [
  'pharmacy',
  'supplement_shop',
  'fertility_care',
  'general_retail',
  'agro_input',
  'dispensary',
  'clinic',
  'dental_clinic',
  'hospital',
];

const CURRENCIES = ['TZS', 'KES', 'UGX', 'USD'];

export const CreateEditShopModal: React.FC<CreateEditShopModalProps> = ({
  open,
  mode,
  initialTenant,
  defaultOwnerName,
  defaultEmail,
  defaultPhone,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType>('pharmacy');
  const [address, setAddress] = useState('');
  const [region, setRegion] = useState('');
  const [district, setDistrict] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [email, setEmail] = useState('');
  const [currency, setCurrency] = useState('TZS');
  const [openingHours, setOpeningHours] = useState('Mon – Sat · 8:00 – 18:00');
  const [isPublicStorefront, setIsPublicStorefront] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (mode === 'edit' && initialTenant) {
      setName(initialTenant.name || '');
      setTagline(initialTenant.tagline || '');
      setBusinessType(initialTenant.businessType || 'pharmacy');
      setAddress(initialTenant.address || '');
      setRegion(initialTenant.region || '');
      setDistrict(initialTenant.district || '');
      setPhone(initialTenant.phone || '');
      setWhatsappPhone(initialTenant.whatsappPhone || initialTenant.phone || '');
      setEmail(initialTenant.email || defaultEmail);
      setCurrency(initialTenant.currency || 'TZS');
      setOpeningHours(initialTenant.openingHours || 'Mon – Sat · 8:00 – 18:00');
      setIsPublicStorefront(initialTenant.isPublicStorefront !== false);
    } else {
      setName('');
      setTagline('');
      setBusinessType('pharmacy');
      setAddress('');
      setRegion('');
      setDistrict('');
      setPhone(defaultPhone || '');
      setWhatsappPhone(defaultPhone || '');
      setEmail(defaultEmail || '');
      setCurrency('TZS');
      setOpeningHours('Mon – Sat · 8:00 – 18:00');
      setIsPublicStorefront(true);
    }
  }, [open, mode, initialTenant, defaultEmail, defaultPhone]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (name.trim().length < 2) {
      setError('Enter a shop name (at least 2 characters).');
      return;
    }
    if (!address.trim() && !region.trim()) {
      setError('Enter the shop physical address or region.');
      return;
    }
    if (!phone.trim()) {
      setError('Enter a contact phone number for this shop.');
      return;
    }

    setSaving(true);
    try {
      if (mode === 'edit' && initialTenant) {
        await updateTenantProfile(initialTenant.id, {
          name: name.trim(),
          tagline: tagline.trim(),
          businessType,
          ownerName: initialTenant.ownerName || defaultOwnerName || 'Shop Owner',
          phone: phone.trim(),
          whatsappPhone: (whatsappPhone || phone).trim(),
          email: email.trim(),
          address: address.trim(),
          region: region.trim(),
          district: district.trim(),
          openingHours: openingHours.trim(),
          currency,
          logoUrl: initialTenant.logoUrl || '',
          isPublicStorefront,
        });
        await onSaved(initialTenant.id, false);
      } else {
        const newTenantId = await createTenantShop({
          name: name.trim(),
          tagline: tagline.trim(),
          businessType,
          ownerName: defaultOwnerName || 'Shop Owner',
          phone: phone.trim(),
          whatsappPhone: (whatsappPhone || phone).trim(),
          email: email.trim(),
          address: address.trim() || `${district.trim()}, ${region.trim()}`.replace(/^,\s*|,\s*$/g, ''),
          region: region.trim(),
          district: district.trim(),
          currency,
          isPublicStorefront,
        });
        await onSaved(newTenantId, true);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save shop details.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 bg-[#0F2557] text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">
                {mode === 'edit' ? `Edit Shop — ${initialTenant?.name || ''}` : 'Create Additional Shop / Branch'}
              </h2>
              <p className="text-xs text-blue-100">
                {mode === 'edit'
                  ? `Shop ID: ${initialTenant?.id || ''}`
                  : 'Operates in its own independent workspace under your single owner login'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 transition"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {mode === 'create' && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
              <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <p>
                <strong>Independent Workspace & Per-Shop Subscription:</strong> This shop will receive its own unique Shop ID, isolated products, inventory, sales, customers, employees, and its own separate subscription (starts with a 14-day trial; standard rates: TZS 49,900/mo per shop). Your existing shops remain completely untouched.
              </p>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Shop / Branch Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Tabasamu Pharmacy — Mwanza Branch"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Business Type <span className="text-rose-500">*</span>
              </label>
              <select
                value={businessType}
                onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557] bg-white"
              >
                {BUSINESS_TYPES.map((bt) => (
                  <option key={bt} value={bt}>
                    {INDUSTRY_PROFILES[bt]?.label || bt}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                {INDUSTRY_PROFILES[businessType]?.description || ''}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557] bg-white"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Region / City <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="e.g. Dar es Salaam, Arusha, Mwanza"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">District / Area</label>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                placeholder="e.g. Kinondoni, Ilala, Nyamagana"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Physical Address <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street name, building, plot number"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Shop Phone <span className="text-rose-500">*</span>
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+255 7XX XXX XXX"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">WhatsApp Phone</label>
              <input
                type="tel"
                value={whatsappPhone}
                onChange={(e) => setWhatsappPhone(e.target.value)}
                placeholder="+255 7XX XXX XXX"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Shop Contact Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="branch@example.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Hours</label>
              <input
                type="text"
                value={openingHours}
                onChange={(e) => setOpeningHours(e.target.value)}
                placeholder="Mon – Sat · 8:00 – 18:00"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tagline (Optional)</label>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                placeholder="Short description shown on receipts and storefront"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2557]"
              />
            </div>

            <div className="sm:col-span-2 flex items-center gap-2 pt-1">
              <input
                id="modal-public-storefront"
                type="checkbox"
                checked={isPublicStorefront}
                onChange={(e) => setIsPublicStorefront(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-[#0F2557]"
              />
              <label htmlFor="modal-public-storefront" className="text-xs text-slate-700">
                List this shop on the public FertiCare Marketplace storefront
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-[#0F2557] hover:bg-[#173576] rounded-lg transition disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {mode === 'edit' ? 'Save Shop Details' : 'Create Shop Workspace'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
