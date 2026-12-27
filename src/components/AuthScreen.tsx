import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Globe,
  KeyRound,
  LogOut,
  Mail,
  Pause,
  Play,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  UserPlus,
} from 'lucide-react';
import heroCorporateImg from '../assets/images/hero_corporate_erp_1798221237183.jpg';
import { BrandMark } from './BrandMark';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  claimStaffInvite,
  createTenantShop,
  listLoginAds,
  previewStaffInvite,
} from '../lib/firestoreService';
import { INDUSTRY_PROFILES } from '../lib/industryModules';
import {
  BUSINESS_TYPE_LABELS,
  STAFF_ROLE_LABELS,
  type BusinessType,
  type LoginAd,
  type StaffInvitePreview,
} from '../types/erp';

type AuthMode = 'signin' | 'register' | 'reset';

interface AuthScreenProps {
  initialMode?: 'signin' | 'register';
  onChooseCustomerMode?: () => void;
  onBackToHome?: () => void;
  onEnterDemo?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialMode = 'signin',
  onChooseCustomerMode,
  onBackToHome,
  onEnterDemo,
}) => {
  const { language, setLanguage, pick } = useLanguage();
  const [loginAds, setLoginAds] = useState<LoginAd[]>([]);
  const [adIndex, setAdIndex] = useState(0);
  const [adsPaused, setAdsPaused] = useState(false);

  useEffect(() => {
    let active = true;
    listLoginAds(false)
      .then((ads) => {
        if (active) setLoginAds(ads);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (loginAds.length <= 1 || adsPaused) return;
    const timer = window.setInterval(() => {
      setAdIndex((prev) => (prev + 1) % loginAds.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [loginAds.length, adsPaused]);
  const {
    firebaseUser,
    pendingInviteCode,
    setPendingInviteCode,
    signInGoogle,
    signInEmail,
    registerEmail,
    sendResetPassword,
    resendVerificationEmail,
    refreshAccount,
    signOut,
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>(initialMode);

  useEffect(() => {
    setMode(initialMode);
    setError('');
    setInfo('');
  }, [initialMode]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [regRole, setRegRole] = useState<'shop_owner' | 'shop_staff' | 'customer'>('shop_owner');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  // Onboarding states (when authenticated & verified, without a tenant yet)
  const [onboardTab, setOnboardTab] = useState<'create_shop' | 'join_staff' | 'customer'>(() =>
    pendingInviteCode ? 'join_staff' : 'create_shop'
  );
  const [shopName, setShopName] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType>('fertility_care');
  const [shopPhone, setShopPhone] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [currency, setCurrency] = useState('TZS');
  const [isPublicStorefront, setIsPublicStorefront] = useState(true);
  const [inviteCode, setInviteCode] = useState(pendingInviteCode || '');
  const [showPreAuthInvite, setShowPreAuthInvite] = useState(Boolean(pendingInviteCode));
  const [invitePreview, setInvitePreview] = useState<StaffInvitePreview | null>(null);
  const [verifyingInvite, setVerifyingInvite] = useState(false);

  const handleVerifyInviteCode = async (rawCode?: string) => {
    const codeToCheck = (rawCode ?? inviteCode).trim();
    setError('');
    setInfo('');
    if (!codeToCheck) {
      setError('Please enter your staff invitation code.');
      return;
    }
    setVerifyingInvite(true);
    try {
      const preview = await previewStaffInvite(codeToCheck);
      setInvitePreview(preview);
      if (preview.valid) {
        setInviteCode(preview.code);
        setPendingInviteCode(preview.code);
        setRegRole('shop_staff');
        setInfo(
          `Invitation verified for ${preview.tenantName}${preview.branchName ? ` (${preview.branchName})` : ''} as ${STAFF_ROLE_LABELS[preview.role] || preview.role}. Sign in to your existing account or register a new account below to join immediately.`
        );
      } else {
        setPendingInviteCode('');
        setError(preview.reason || 'This invitation code is no longer valid.');
      }
    } catch (err) {
      setInvitePreview(null);
      setPendingInviteCode('');
      setError(err instanceof Error ? err.message : 'Unable to validate invitation code.');
    } finally {
      setVerifyingInvite(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setInfo('');
    setBusy(true);
    try {
      await signInGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (mode === 'signin') {
        await signInEmail(email, password);
      } else if (mode === 'register') {
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters.');
        }
        await registerEmail({ email, password, displayName, phone, role: regRole });
        setInfo('Account created. Please check your inbox and verify your email address before continuing.');
      } else {
        await sendResetPassword(email);
        setInfo('Password reset link sent. Check your inbox to set a new password.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication error.';
      if (msg.includes('operation-not-allowed')) {
        setError(
          'Email/Password sign-in is not yet enabled in Firebase Console. Sign in instantly with Google above, or enable Email/Password under Firebase Console → Authentication → Sign-in method.'
        );
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateShop = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (shopName.trim().length < 2) {
      setError('Please enter your business or clinic name.');
      return;
    }
    setBusy(true);
    try {
      await createTenantShop({
        name: shopName.trim(),
        businessType,
        phone: shopPhone.trim(),
        address: shopAddress.trim(),
        currency,
        isPublicStorefront,
        ownerName: firebaseUser?.displayName || firebaseUser?.email || 'Shop Owner',
      });
      await refreshAccount();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create shop.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (!inviteCode.trim()) {
      setError('Enter the invite code provided by your shop owner.');
      return;
    }
    setBusy(true);
    try {
      const joined = await claimStaffInvite(inviteCode.trim());
      setPendingInviteCode('');
      setInfo(`Welcome to ${joined.tenantName}! Opening your shop dashboard...`);
      await refreshAccount();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim staff invite.');
    } finally {
      setBusy(false);
    }
  };

  // Case 1: Authenticated but email not verified
  if (firebaseUser && !firebaseUser.emailVerified) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] flex flex-col">
        <div className="bg-[#0F265C] text-slate-200 text-xs px-6 h-9 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <span className="font-semibold tracking-[0.08em] uppercase text-white">FERTICARE ERP</span>
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="inline-flex items-center gap-1 text-sky-200 hover:text-white font-medium"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Homepage
              </button>
            )}
          </div>
          <span className="text-sky-200/80">Powered by KABEYA</span>
        </div>
        <div className="h-[3px] flex">
          <div className="w-[58%] bg-[#0EA5E9]" />
          <div className="w-[42%] bg-[#DC2626]" />
        </div>
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200/90 rounded-2xl shadow-xs p-8">
            <BrandMark size="md" showSubtitle />
            <div className="mt-6 pt-6 border-t border-slate-200">
              <h1 className="text-xl font-display font-bold text-[#0F265C]">Verify your email address</h1>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                We sent a verification link to{' '}
                <span className="font-semibold text-slate-900">{firebaseUser.email}</span>.
                Verify your email to activate tenant-isolated ERP access.
              </p>
              {pendingInviteCode && (
                <div className="mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  Staff invitation code <strong className="font-mono-num">{pendingInviteCode}</strong> is saved and will automatically link you to the shop as soon as you verify your email.
                </div>
              )}
              {info && (
                <div className="mt-4 p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-[#0F265C]">
                  {info}
                </div>
              )}
              {error && (
                <div className="mt-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {error}
                </div>
              )}
              <div className="mt-6 flex flex-col gap-3">
                <button
                  type="button"
                  onClick={refreshAccount}
                  className="w-full py-2.5 px-4 bg-[#162C6B] hover:bg-[#0F265C] text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  I have verified my email
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await resendVerificationEmail();
                      setInfo('Verification email resent.');
                    } catch (e) {
                      setError(e instanceof Error ? e.message : 'Failed to resend email.');
                    }
                  }}
                  className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium rounded-xl transition-colors"
                >
                  Resend verification link
                </button>
                <button
                  type="button"
                  onClick={signOut}
                  className="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  Sign out
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Case 2: Authenticated & verified, onboarding workspace setup
  if (firebaseUser && firebaseUser.emailVerified) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] flex flex-col">
        <div className="bg-[#0F265C] text-slate-200 text-xs px-6 h-9 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <span className="font-semibold tracking-[0.08em] uppercase text-white">FERTICARE ERP</span>
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="inline-flex items-center gap-1 text-sky-200 hover:text-white font-medium"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Homepage
              </button>
            )}
          </div>
          <span className="text-sky-200/80">Multi-Tenant Business Platform</span>
        </div>
        <header className="bg-white px-6 h-[68px] flex items-center justify-between gap-4">
          <BrandMark size="md" showSubtitle />
          <div className="flex items-center gap-4">
            <span className="text-sm text-slate-600 hidden sm:inline">
              {firebaseUser.email}
            </span>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </header>
        <div className="h-[3px] flex">
          <div className="w-[58%] bg-[#0EA5E9]" />
          <div className="w-[42%] bg-[#DC2626]" />
        </div>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-3xl w-full bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
            <div className="p-6 sm:p-8 border-b border-slate-200">
              <h1 className="text-2xl font-display font-bold text-[#0F265C]">
                Set up your FertiCare ERP workspace
              </h1>
              <p className="text-sm text-slate-600 mt-1.5">
                Register an independent shop with a 14-day full-access trial, join an existing shop as staff, or browse registered shops as a customer.
              </p>

              <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setOnboardTab('create_shop');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    onboardTab === 'create_shop'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Store className="w-4 h-4" />
                  Register a Shop
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardTab('join_staff');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    onboardTab === 'join_staff'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="w-4 h-4" />
                  Join as Staff
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardTab('customer');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    onboardTab === 'customer'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShoppingBag className="w-4 h-4" />
                  Browse as Customer
                </button>
              </div>
            </div>

            <div className="p-6 sm:p-8">
              {error && (
                <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {error}
                </div>
              )}

              {onboardTab === 'create_shop' && (
                <form onSubmit={handleCreateShop} className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Business / Shop Name *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        placeholder="e.g. TABASAMU Fertility Care"
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Business / Healthcare Facility Type *
                      </label>
                      <select
                        value={businessType}
                        onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B] bg-white"
                      >
                        {Object.entries(BUSINESS_TYPE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Auto-activated Modules & Departments Preview */}
                  {INDUSTRY_PROFILES[businessType] && (
                    <div className="p-3.5 rounded-xl bg-sky-50/80 border border-sky-200/80 text-xs space-y-1.5">
                      <div className="font-bold text-[#0F265C] flex items-center justify-between gap-2">
                        <span>Auto-Configured Workspace: {INDUSTRY_PROFILES[businessType].label}</span>
                        <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-md bg-white text-[#0F265C] border border-sky-200">
                          {INDUSTRY_PROFILES[businessType].isHealthcare ? 'Healthcare ERP' : 'Business ERP'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">{INDUSTRY_PROFILES[businessType].description}</p>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {INDUSTRY_PROFILES[businessType].defaultDepartments.map((dept) => (
                          <span
                            key={dept}
                            className="px-2 py-0.5 text-[10px] font-semibold bg-white text-slate-700 border border-slate-200 rounded-md"
                          >
                            {dept}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Business Phone / WhatsApp
                      </label>
                      <input
                        type="tel"
                        maxLength={40}
                        placeholder="+255 7XX XXX XXX"
                        value={shopPhone}
                        onChange={(e) => setShopPhone(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Reporting Currency
                      </label>
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B] bg-white"
                      >
                        <option value="TZS">TZS — Tanzanian Shilling</option>
                        <option value="KES">KES — Kenyan Shilling</option>
                        <option value="UGX">UGX — Ugandan Shilling</option>
                        <option value="USD">USD — US Dollar</option>
                        <option value="EUR">EUR — Euro</option>
                        <option value="ZAR">ZAR — South African Rand</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Physical Address / Location
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      placeholder="Street, District, City"
                      value={shopAddress}
                      onChange={(e) => setShopAddress(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                    />
                  </div>

                  <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPublicStorefront}
                      onChange={(e) => setIsPublicStorefront(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-[#162C6B] focus:ring-[#162C6B]"
                    />
                    <span className="text-sm text-slate-700">
                      <span className="font-semibold text-slate-900">List shop on customer marketplace</span>
                      <span className="block text-xs text-slate-500 mt-0.5">
                        Allow customers to browse public products and submit direct orders to your shop. Private financial records remain strictly isolated.
                      </span>
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-[#162C6B] hover:bg-[#0F265C] disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors"
                  >
                    <Building2 className="w-4 h-4" />
                    {busy ? 'Creating Tenant Workspace...' : 'Create Shop & Start 14-Day Trial'}
                  </button>
                </form>
              )}

              {onboardTab === 'join_staff' && (
                <form onSubmit={handleClaimInvite} className="space-y-4 max-w-lg">
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Enter the invitation code issued by your Shop Owner. Signed in as{' '}
                    <span className="font-semibold text-slate-900">{firebaseUser.email}</span>.
                    You do not need a new account — accepting links your existing account directly to the shop.
                  </p>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Staff Invitation Code *
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        placeholder="e.g. INV_M8K2A9_X4B1"
                        value={inviteCode}
                        onChange={(e) => {
                          setInviteCode(e.target.value);
                          setInvitePreview(null);
                        }}
                        className="flex-1 px-3.5 py-2.5 text-sm font-mono-num uppercase border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                      />
                      <button
                        type="button"
                        disabled={verifyingInvite || !inviteCode.trim()}
                        onClick={() => handleVerifyInviteCode()}
                        className="px-4 py-2.5 text-xs font-semibold text-[#162C6B] bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-xl whitespace-nowrap"
                      >
                        {verifyingInvite ? 'Checking...' : 'Check Code'}
                      </button>
                    </div>
                  </div>
                  {invitePreview && invitePreview.valid && (
                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1 text-emerald-900">
                      <div className="font-bold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        Valid Invitation Confirmed
                      </div>
                      <div>
                        Shop: <strong>{invitePreview.tenantName}</strong>
                        {invitePreview.branchName ? ` · Branch: ${invitePreview.branchName}` : ''}
                      </div>
                      <div>
                        Assigned Role: <strong>{STAFF_ROLE_LABELS[invitePreview.role] || invitePreview.role}</strong>
                        {invitePreview.expiresAtIso ? ` · Expires: ${invitePreview.expiresAtIso.slice(0, 10)}` : ''}
                      </div>
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#162C6B] hover:bg-[#0F265C] disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors"
                  >
                    <KeyRound className="w-4 h-4" />
                    {busy ? 'Joining Shop...' : 'Accept Invitation & Open Shop Dashboard'}
                  </button>
                </form>
              )}

              {onboardTab === 'customer' && (
                <div className="space-y-4">
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Browse registered fertility care clinics, pharmacies, supplement shops, and agro-input stores on FertiCare ERP. View verified stock, place orders, and track receipts.
                  </p>
                  <button
                    type="button"
                    onClick={onChooseCustomerMode}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#162C6B] hover:bg-[#0F265C] text-white text-sm font-semibold rounded-xl transition-colors"
                  >
                    Open Customer Marketplace
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Case 3: Signed out — Clean two-column FertiCare Royal Navy enterprise login screen
  return (
    <div className="min-h-screen bg-[#F4F7FB] flex flex-col">
      <div className="h-[3px] flex">
        <div className="w-[58%] bg-[#0EA5E9]" />
        <div className="w-[42%] bg-[#DC2626]" />
      </div>
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12">
        {/* LEFT COLUMN: Paid Animated Advertisements Showcase (with FertiCare corporate fallback) */}
        <div className="lg:col-span-6 relative overflow-hidden bg-[linear-gradient(155deg,#0A1D4D_0%,#112F74_52%,#1465A8_100%)] text-white p-8 sm:p-10 flex flex-col justify-between min-h-[380px]">
          <div className="relative z-10 flex items-center justify-between gap-4">
            <BrandMark size="lg" inverted showSubtitle />
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white border border-white/15 transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {pick('Rudi Mwanzo', 'Homepage')}
              </button>
            )}
          </div>

          {loginAds.length > 0 ? (
            (() => {
              const ad = loginAds[adIndex % loginAds.length];
              const animClass =
                ad.animationStyle === 'pulse_glow'
                  ? 'animate-pulse'
                  : ad.animationStyle === 'slide_fade'
                    ? 'transition-all duration-700'
                    : 'scale-[1.03] transition-transform duration-[6000ms] ease-out';
              return (
                <div className="relative z-10 my-8 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-1 rounded-md bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-bold uppercase tracking-widest">
                      {pick('Tangazo Lililolipiwa', 'Sponsored Partner')} · {ad.advertiserName}
                    </span>
                    {loginAds.length > 1 && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setAdIndex((prev) => (prev - 1 + loginAds.length) % loginAds.length)}
                          className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20"
                          aria-label="Previous ad"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdsPaused((p) => !p)}
                          className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20"
                          aria-label={adsPaused ? 'Play ads' : 'Pause ads'}
                        >
                          {adsPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdIndex((prev) => (prev + 1) % loginAds.length)}
                          className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20"
                          aria-label="Next ad"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl overflow-hidden border border-white/20 bg-slate-950/40 shadow-2xl aspect-[16/10] relative">
                    {ad.mediaType === 'video' ? (
                      <video
                        key={ad.id}
                        src={ad.mediaUrl}
                        autoPlay
                        muted
                        loop
                        playsInline
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <img
                        key={ad.id}
                        src={ad.mediaUrl}
                        alt={ad.campaignTitle}
                        className={`w-full h-full object-cover ${animClass}`}
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0A1D4D]/90 via-transparent to-transparent" />
                    <div className="absolute bottom-0 inset-x-0 p-5 space-y-2">
                      <h2 className="text-xl sm:text-2xl font-display font-extrabold text-white leading-tight">
                        {ad.campaignTitle}
                      </h2>
                      {ad.tagline && <p className="text-xs sm:text-sm text-sky-100/90">{ad.tagline}</p>}
                      {ad.ctaUrl && (
                        <a
                          href={ad.ctaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#0F265C] hover:bg-sky-50 text-xs font-bold shadow-sm"
                        >
                          {ad.ctaText || 'Learn More'}
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="relative z-10 my-8 space-y-5">
              <div className="rounded-2xl overflow-hidden border border-white/20 shadow-2xl aspect-[16/9] relative">
                <img
                  src={heroCorporateImg}
                  alt="FertiCare ERP Business Operations"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0A1D4D]/90 via-[#0A1D4D]/35 to-transparent" />
                <div className="absolute bottom-0 inset-x-0 p-5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-sky-300">
                    {pick('MFUMO WA KISASA WA BIASHARA', 'MULTI-TENANT ENTERPRISE ERP')}
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-white mt-1 leading-tight">
                    {pick(
                      'Simamia mauzo, dozi za wagonjwa, madeni, Ankara na akiba sehemu moja.',
                      'Manage sales, patient dosage follow-ups, debts, VAT invoices & inventory in one cloud.'
                    )}
                  </h1>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-sky-100/90">
                <div className="p-3.5 rounded-xl bg-white/10 border border-white/15 flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-white">{pick('Jaribio la Bure Siku 14', '14-Day Free Trial')}</div>
                    <div className="text-[11px] text-sky-100/80 mt-0.5">
                      {pick('Kila duka lina hifadhi yake binafsi na salama.', 'Strict multi-tenant isolation for every business.')}
                    </div>
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white/10 border border-white/15 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-white">{pick('Ufuatiliaji wa Dozi & VAT 18%', 'Dosage Care & 18% VAT')}</div>
                    <div className="text-[11px] text-sky-100/80 mt-0.5">
                      {pick('Proforma, Ankara, Risiti na ujumbe wa SMS/WhatsApp.', 'Proforma, Invoices, Receipts & approved SMS/WhatsApp.')}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="relative z-10 pt-4 border-t border-white/15 text-xs text-sky-200/80 flex items-center justify-between gap-4">
            <span>FertiCare ERP · Powered by KABEYA</span>
            <span>{pick('Jaribio la Bure Siku 14', '14-Day Free Trial')}</span>
          </div>
        </div>

        {/* RIGHT COLUMN: Login / Register Form + Language Switcher + Demo Training Account */}
        <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10">
          <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl shadow-xs p-7 sm:p-8">
            <div className="mb-4 flex items-center justify-between gap-2">
              {onBackToHome ? (
                <button
                  type="button"
                  onClick={onBackToHome}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F265C] transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {pick('Rudi Mwanzo', 'Back to Home')}
                </button>
              ) : (
                <span />
              )}
              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                <Globe className="w-3.5 h-3.5 text-slate-400 ml-1.5" />
                <button
                  type="button"
                  onClick={() => setLanguage('sw')}
                  className={`px-2 py-0.5 rounded-md ${
                    language === 'sw' ? 'bg-[#0F265C] text-white' : 'text-slate-600'
                  }`}
                >
                  SW
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={`px-2 py-0.5 rounded-md ${
                    language === 'en' ? 'bg-[#0F265C] text-white' : 'text-slate-600'
                  }`}
                >
                  EN
                </button>
              </div>
            </div>
            <div className="mb-6">
              <h2 className="text-xl font-display font-bold text-[#0F265C]">
                {mode === 'signin'
                  ? 'Sign in to FertiCare ERP'
                  : mode === 'register'
                    ? 'Create an account'
                    : 'Reset your password'}
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                {mode === 'signin'
                  ? 'Access your shop dashboard, customer orders, or platform console.'
                  : mode === 'register'
                    ? 'Register with email or continue instantly with Google.'
                    : 'Enter your account email to receive a secure password reset link.'}
              </p>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                {error}
              </div>
            )}
            {info && (
              <div className="mb-4 p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-[#0F265C] leading-relaxed">
                {info}
              </div>
            )}

            {/* Pre-auth Staff Invitation Code Entry (Works for BOTH new staff registration & existing accounts!) */}
            {mode !== 'reset' && (
              <div className="mb-4 rounded-xl border border-sky-200/80 bg-sky-50/60 p-3">
                <button
                  type="button"
                  onClick={() => setShowPreAuthInvite((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-bold text-[#0F265C]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#1465A8]" />
                    {invitePreview?.valid
                      ? `Staff Invite Ready: ${invitePreview.tenantName}`
                      : 'Have a Staff Invitation Code?'}
                  </span>
                  <span className="text-[11px] font-semibold text-[#1465A8]">
                    {showPreAuthInvite ? 'Hide' : 'Enter Code'}
                  </span>
                </button>
                {showPreAuthInvite && (
                  <div className="mt-2.5 space-y-2.5">
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Enter the code from your shop owner to verify your shop &amp; role first, then sign in (existing account) or register below.
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={inviteCode}
                        onChange={(e) => {
                          setInviteCode(e.target.value);
                          if (!e.target.value.trim()) {
                            setInvitePreview(null);
                            setPendingInviteCode('');
                          }
                        }}
                        placeholder="INV_XXXX_YYYY"
                        className="flex-1 px-3 py-2 text-xs font-mono-num uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25"
                      />
                      <button
                        type="button"
                        disabled={verifyingInvite || !inviteCode.trim()}
                        onClick={() => handleVerifyInviteCode()}
                        className="px-3 py-2 text-xs font-semibold text-white bg-[#162C6B] hover:bg-[#0F265C] disabled:opacity-50 rounded-lg whitespace-nowrap"
                      >
                        {verifyingInvite ? 'Checking...' : 'Verify Code'}
                      </button>
                    </div>
                    {invitePreview?.valid && (
                      <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 space-y-0.5">
                        <div className="font-bold flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            {invitePreview.tenantName}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setInviteCode('');
                              setInvitePreview(null);
                              setPendingInviteCode('');
                            }}
                            className="text-[10px] underline text-slate-500"
                          >
                            Clear
                          </button>
                        </div>
                        <div>
                          Role: <strong>{STAFF_ROLE_LABELS[invitePreview.role] || invitePreview.role}</strong>
                          {invitePreview.branchName ? ` · Branch: ${invitePreview.branchName}` : ''}
                        </div>
                        {invitePreview.emailRestricted && invitePreview.maskedEmail && (
                          <div className="text-[10px] text-emerald-800">
                            Assigned to: <strong>{invitePreview.maskedEmail}</strong>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {mode !== 'reset' && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleSignIn}
                  className="w-full flex items-center justify-center gap-3 py-2.5 px-4 bg-[#0F265C] hover:bg-[#162C6B] disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M12 5.04c1.94 0 3.68.67 5.05 1.98l3.77-3.77C18.53 1.19 15.54 0 12 0 7.31 0 3.26 2.69 1.28 6.61l4.4 3.41C6.72 6.95 9.15 5.04 12 5.04z"
                    />
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.71 2.88c2.17-2 3.71-4.94 3.71-8.7z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.68 14.02c-.24-.71-.38-1.47-.38-2.27s.14-1.56.38-2.27L1.28 6.07A11.96 11.96 0 0 0 0 11.75c0 1.93.46 3.75 1.28 5.38l4.4-3.11z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.71-2.88c-1.08.72-2.45 1.16-4.23 1.16-2.85 0-5.28-1.91-6.15-4.51l-4.4 3.41C3.26 21.31 7.31 24 12 24z"
                    />
                  </svg>
                  Continue with Google
                </button>

                <div className="relative my-5">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-slate-200" />
                  </div>
                  <div className="relative flex justify-center text-xs">
                    <span className="bg-white px-3 text-slate-400">or use email &amp; password</span>
                  </div>
                </div>
              </>
            )}

            <form onSubmit={handleEmailAuth} className="space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Dr. Amina Hassan"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Phone Number
                      </label>
                      <input
                        type="tel"
                        maxLength={40}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+255..."
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Account Role
                      </label>
                      <select
                        value={regRole}
                        onChange={(e) => setRegRole(e.target.value as 'shop_owner' | 'shop_staff' | 'customer')}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B] bg-white"
                      >
                        <option value="shop_owner">Shop Owner</option>
                        <option value="shop_staff">Shop Staff</option>
                        <option value="customer">Customer</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@business.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                />
              </div>

              {mode !== 'reset' && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      Password
                    </label>
                    {mode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('reset');
                          setError('');
                          setInfo('');
                        }}
                        className="text-xs font-semibold text-[#1465A8] hover:text-[#0F265C]"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#162C6B] hover:bg-[#0F265C] disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors"
              >
                <Mail className="w-4 h-4" />
                {busy
                  ? 'Please wait...'
                  : mode === 'signin'
                    ? 'Sign in with Email'
                    : mode === 'register'
                      ? 'Create Account'
                      : 'Send Password Reset Link'}
              </button>
            </form>

            <div className="mt-5 pt-5 border-t border-slate-200 text-center text-xs text-slate-600">
              {mode === 'signin' ? (
                <>
                  New to FertiCare ERP?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError('');
                      setInfo('');
                    }}
                    className="font-semibold text-[#1465A8] hover:text-[#0F265C]"
                  >
                    Register an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signin');
                      setError('');
                      setInfo('');
                    }}
                    className="font-semibold text-[#1465A8] hover:text-[#0F265C]"
                  >
                    Sign in
                  </button>
                </>
              )}
            </div>

            {onEnterDemo && (
              <div className="mt-4 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onEnterDemo}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold rounded-xl transition-colors shadow-xs"
                >
                  <Sparkles className="w-4 h-4" />
                  {pick(
                    'Jaribu Akaunti ya Mafunzo (Demo) Bila Kujisajili',
                    'Try Demo Training Account (No Registration)'
                  )}
                </button>
                <p className="text-[10px] text-slate-400 text-center mt-1.5">
                  {pick(
                    'Mazingira salama ya kujifunzia — hayagusi data halisi za biashara yoyote.',
                    'Isolated practice sandbox — completely separate from live business databases.'
                  )}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
