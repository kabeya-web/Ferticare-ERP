import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Film,
  Image as ImageIcon,
  Megaphone,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  createLoginAd,
  deleteLoginAd,
  listLoginAds,
  updateLoginAd,
} from '../lib/firestoreService';
import { compressImageToDataUrl, formatMoney, todayIsoDate } from '../lib/format';
import type { LoginAd, LoginAdAnimation, LoginAdMediaType } from '../types/erp';

export const LoginAdsPanel: React.FC = () => {
  const [ads, setAds] = useState<LoginAd[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [advertiserName, setAdvertiserName] = useState('');
  const [campaignTitle, setCampaignTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [mediaType, setMediaType] = useState<LoginAdMediaType>('image');
  const [mediaUrl, setMediaUrl] = useState('');
  const [animationStyle, setAnimationStyle] = useState<LoginAdAnimation>('ken_burns');
  const [ctaText, setCtaText] = useState('Learn More');
  const [ctaUrl, setCtaUrl] = useState('');
  const [paymentAmount, setPaymentAmount] = useState(150000);
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'pending' | 'unpaid'>('paid');
  const [approvalStatus, setApprovalStatus] = useState<'approved' | 'pending' | 'rejected'>('approved');
  const [isActive, setIsActive] = useState(true);
  const [priority, setPriority] = useState(10);
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [expiryDate, setExpiryDate] = useState(
    new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  );

  const loadAds = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listLoginAds(true);
      setAds(list);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load advertisements.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAds();
  }, [loadAds]);

  const resetForm = () => {
    setEditingId(null);
    setAdvertiserName('');
    setCampaignTitle('');
    setTagline('');
    setMediaType('image');
    setMediaUrl('');
    setAnimationStyle('ken_burns');
    setCtaText('Learn More');
    setCtaUrl('');
    setPaymentAmount(150000);
    setPaymentStatus('paid');
    setApprovalStatus('approved');
    setIsActive(true);
    setPriority(10);
    setStartDate(todayIsoDate());
    setExpiryDate(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  };

  const handleUploadImage = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) {
      setBanner({ type: 'error', text: 'Image file is too large (max 8 MB before compression).' });
      return;
    }
    try {
      const dataUrl = await compressImageToDataUrl(file, 960, 0.76);
      if (dataUrl.length > 380_000) {
        const smaller = await compressImageToDataUrl(file, 720, 0.65);
        setMediaType('image');
        setMediaUrl(smaller);
      } else {
        setMediaType('image');
        setMediaUrl(dataUrl);
      }
    } catch {
      setBanner({ type: 'error', text: 'Failed to process ad image.' });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advertiserName.trim() || !campaignTitle.trim() || !mediaUrl.trim()) {
      setBanner({
        type: 'error',
        text: 'Advertiser name, campaign title, and image/video media URL are required.',
      });
      return;
    }
    if (startDate && expiryDate && expiryDate < startDate) {
      setBanner({
        type: 'error',
        text: 'Expiry date must be on or after the start date.',
      });
      return;
    }
    if (mediaUrl.trim().length > 420_000) {
      setBanner({
        type: 'error',
        text: 'Uploaded image is still too large for Firestore. Please upload a smaller image or paste an HTTPS media URL.',
      });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      const payload = {
        advertiserName: advertiserName.trim(),
        campaignTitle: campaignTitle.trim(),
        tagline: tagline.trim(),
        mediaType,
        mediaUrl: mediaUrl.trim(),
        animationStyle,
        ctaText: ctaText.trim() || 'Learn More',
        ctaUrl: ctaUrl.trim(),
        paymentAmount: Math.max(0, Number(paymentAmount) || 0),
        currency: 'TZS',
        paymentStatus,
        approvalStatus,
        isActive,
        priority: Math.max(0, Math.min(1000, Math.round(Number(priority) || 10))),
        startDate,
        expiryDate,
      };
      if (editingId) {
        await updateLoginAd(editingId, payload);
        setBanner({ type: 'success', text: `Updated advertisement "${campaignTitle.trim()}".` });
      } else {
        await createLoginAd(payload);
        setBanner({ type: 'success', text: `Created paid login advertisement "${campaignTitle.trim()}".` });
      }
      resetForm();
      await loadAds();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickToggle = async (ad: LoginAd, patch: Partial<LoginAd>) => {
    setSaving(true);
    setBanner(null);
    try {
      await updateLoginAd(ad.id, patch);
      setBanner({ type: 'success', text: `Updated status for "${ad.campaignTitle}".` });
      await loadAds();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setSaving(false);
    }
  };

  const today = todayIsoDate();

  return (
    <div className="space-y-6">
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
          <button type="button" onClick={() => setBanner(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs">
        <div className="font-bold text-[#0F2557] dark:text-sky-200 flex items-center gap-2">
          <Megaphone className="w-4 h-4" />
          Paid Animated Login Showcase Policy
        </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
          Only advertisements marked <strong>Paid</strong> + <strong>Approved</strong> + <strong>Active</strong> within their active start/expiry dates appear publicly in the left showcase column of the FertiCare ERP Login Page.
        </p>
      </div>

      {/* Create / Edit Ad Form */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {editingId ? 'Edit Login Advertisement' : 'Create Paid Login Advertisement'}
          </h3>
          {editingId && (
            <button type="button" onClick={resetForm} className="text-xs text-slate-500 underline">
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Advertiser / Company *</label>
            <input
              type="text"
              required
              value={advertiserName}
              onChange={(e) => setAdvertiserName(e.target.value)}
              placeholder="e.g. AfyaLink Pharma TZ"
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Campaign Headline *</label>
            <input
              type="text"
              required
              value={campaignTitle}
              onChange={(e) => setCampaignTitle(e.target.value)}
              placeholder="Wholesale Fertility & Wellness Supply"
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Tagline / Subcopy</label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Same-day Dar es Salaam & upcountry dispatch"
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Media Type</label>
            <select
              value={mediaType}
              onChange={(e) => setMediaType(e.target.value as LoginAdMediaType)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="image">Animated Image</option>
              <option value="video">HTML5 Video (MP4/WebM)</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Media URL or Upload Image *</label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={mediaUrl}
                onChange={(e) => setMediaUrl(e.target.value)}
                placeholder="https://... (image or .mp4 video)"
                className="flex-1 px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <label className="inline-flex items-center gap-1 px-3 py-2 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Img
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadImage(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Animation Style</label>
            <select
              value={animationStyle}
              onChange={(e) => setAnimationStyle(e.target.value as LoginAdAnimation)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="ken_burns">Ken Burns Slow Zoom</option>
              <option value="slide_fade">Smooth Slide Fade</option>
              <option value="pulse_glow">Subtle Pulse Glow</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Fee Paid (TZS)</label>
            <input
              type="number"
              min={0}
              value={paymentAmount}
              onChange={(e) => setPaymentAmount(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-3 py-2 font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Payment Status</label>
            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value as 'paid' | 'pending' | 'unpaid')}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="unpaid">Unpaid</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Approval</label>
            <select
              value={approvalStatus}
              onChange={(e) => setApprovalStatus(e.target.value as 'approved' | 'pending' | 'rejected')}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Start Date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Expiry Date</label>
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Priority</label>
            <input
              type="number"
              min={1}
              max={1000}
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value) || 10)}
              className="w-full px-3 py-2 font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
          <div>
            <label className="block font-semibold mb-1">CTA Button Text</label>
            <input
              type="text"
              value={ctaText}
              onChange={(e) => setCtaText(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">CTA Link URL (optional)</label>
            <input
              type="url"
              value={ctaUrl}
              onChange={(e) => setCtaUrl(e.target.value)}
              placeholder="https://advertiser.co.tz"
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="rounded text-[#132B67]"
              />
              Active Campaign
            </label>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
            >
              <Plus className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : editingId ? 'Update Ad' : 'Publish Ad'}
            </button>
          </div>
        </div>
      </form>

      {/* Ads List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
          All Login Advertisements ({ads.length})
        </div>
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading ads...</div>
        ) : ads.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No paid login ads created yet. The Login Page will show the FertiCare ERP corporate showcase until a paid &amp; approved ad is active.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {ads.map((ad) => {
              const liveNow =
                ad.isActive &&
                ad.paymentStatus === 'paid' &&
                ad.approvalStatus === 'approved' &&
                ad.startDate <= today &&
                ad.expiryDate >= today;
              return (
                <div key={ad.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-16 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                      {ad.mediaType === 'video' ? (
                        <Film className="w-5 h-5 text-slate-400" />
                      ) : ad.mediaUrl ? (
                        <img src={ad.mediaUrl} alt={ad.campaignTitle} className="w-full h-full object-contain" />
                      ) : (
                        <ImageIcon className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                        <span>{ad.campaignTitle}</span>
                        <span className="text-[10px] font-normal text-slate-500">by {ad.advertiserName}</span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md ${
                            liveNow ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {liveNow ? 'Live on Login Page' : 'Hidden'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                        {formatMoney(ad.paymentAmount, ad.currency)} ({ad.paymentStatus}) · {ad.approvalStatus} · {ad.startDate} → {ad.expiryDate} · Priority {ad.priority}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ad.paymentStatus !== 'paid' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleQuickToggle(ad, { paymentStatus: 'paid' })}
                        className="px-2 py-1 text-[10px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg"
                      >
                        Mark Paid
                      </button>
                    )}
                    {ad.approvalStatus !== 'approved' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleQuickToggle(ad, { approvalStatus: 'approved' })}
                        className="px-2 py-1 text-[10px] font-bold bg-sky-50 text-sky-700 hover:bg-sky-100 rounded-lg"
                      >
                        Approve
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleQuickToggle(ad, { isActive: !ad.isActive })}
                      className="px-2 py-1 text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 rounded-lg"
                    >
                      {ad.isActive ? 'Pause' : 'Activate'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(ad.id);
                        setAdvertiserName(ad.advertiserName);
                        setCampaignTitle(ad.campaignTitle);
                        setTagline(ad.tagline);
                        setMediaType(ad.mediaType);
                        setMediaUrl(ad.mediaUrl);
                        setAnimationStyle(ad.animationStyle);
                        setCtaText(ad.ctaText);
                        setCtaUrl(ad.ctaUrl);
                        setPaymentAmount(ad.paymentAmount);
                        setPaymentStatus(ad.paymentStatus);
                        setApprovalStatus(ad.approvalStatus);
                        setIsActive(ad.isActive);
                        setPriority(ad.priority);
                        setStartDate(ad.startDate);
                        setExpiryDate(ad.expiryDate);
                      }}
                      className="p-1.5 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await deleteLoginAd(ad.id);
                          setBanner({ type: 'success', text: `Deleted advertisement "${ad.campaignTitle}".` });
                          await loadAds();
                        } catch (err) {
                          setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Delete failed.' });
                        }
                      }}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
