import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  ShieldCheck,
  ShoppingBag,
  Store,
  UserPlus,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { useAuth } from '../contexts/AuthContext';
import { claimStaffInvite, createTenantShop } from '../lib/firestoreService';
import { BUSINESS_TYPE_LABELS, type BusinessType } from '../types/erp';

type AuthMode = 'signin' | 'register' | 'reset';

interface AuthScreenProps {
  initialMode?: 'signin' | 'register';
  onChooseCustomerMode?: () => void;
  onBackToHome?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialMode = 'signin',
  onChooseCustomerMode,
  onBackToHome,
}) => {
  const {
    firebaseUser,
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
  const [onboardTab, setOnboardTab] = useState<'create_shop' | 'join_staff' | 'customer'>('create_shop');
  const [shopName, setShopName] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType>('fertility_care');
  const [shopPhone, setShopPhone] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [currency, setCurrency] = useState('TZS');
  const [isPublicStorefront, setIsPublicStorefront] = useState(true);
  const [inviteCode, setInviteCode] = useState('');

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
    if (!inviteCode.trim()) {
      setError('Enter the invite code provided by your shop owner.');
      return;
    }
    setBusy(true);
    try {
      await claimStaffInvite(inviteCode.trim());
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
                        Business Category *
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
                <form onSubmit={handleClaimInvite} className="space-y-4 max-w-md">
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Enter the invite code issued by your Shop Owner for{' '}
                    <span className="font-semibold text-slate-900">{firebaseUser.email}</span>.
                    Your role permissions are verified directly against the shop&apos;s invite record.
                  </p>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Staff Invite Code *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. INV_M8K2A9_X4B1"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm font-mono-num border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#162C6B] hover:bg-[#0F265C] disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors"
                  >
                    <KeyRound className="w-4 h-4" />
                    {busy ? 'Verifying Invite...' : 'Join Shop Workspace'}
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
        {/* Left enterprise navy-to-blue gradient value panel */}
        <div className="lg:col-span-5 bg-[linear-gradient(155deg,#0A1D4D_0%,#112F74_52%,#1465A8_100%)] text-white p-8 sm:p-12 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4">
              <BrandMark size="lg" inverted showSubtitle />
              {onBackToHome && (
                <button
                  type="button"
                  onClick={onBackToHome}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white border border-white/15 transition-colors whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Mwanzo / Home
                </button>
              )}
            </div>
            <div className="mt-14 max-w-md">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-sky-200/85 mb-2">
                Multi-Tenant Healthcare &amp; Retail ERP
              </div>
              <h1 className="text-3xl sm:text-4xl font-display font-extrabold tracking-tight leading-tight text-white">
                Independent multi-tenant ERP for health, wellness &amp; retail shops.
              </h1>
              <p className="mt-4 text-sm sm:text-base text-sky-100/85 leading-relaxed">
                Manage POS sales, inventory &amp; expiry dates, customer debts, Akiba savings, NextSMS &amp; WhatsApp follow-ups, financial P&amp;L reports, and AI insights under strict tenant isolation.
              </p>
            </div>

            <div className="mt-10 space-y-4 text-sm text-sky-100/90">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Database-enforced tenant &amp; financial isolation</div>
                  <div className="text-xs text-sky-100/75 mt-0.5">
                    Every shop operates in its own isolated Firestore workspace with role-based staff controls, hidden admin profit/cost ledgers, and automated subscription checks.
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Complete Base44 data migration built in</div>
                  <div className="text-xs text-sky-100/75 mt-0.5">
                    Import existing CSV &amp; JSON records for products, customers, sales, expenses, and debts with duplicate detection and validation reports.
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-white/15 text-xs text-sky-200/80 flex items-center justify-between gap-4">
            <span>FertiCare ERP · Powered by KABEYA</span>
            <span>Multi-Tenant Cloud Platform</span>
          </div>
        </div>

        {/* Right auth card */}
        <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-12">
          <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl shadow-xs p-7 sm:p-8">
            {onBackToHome && (
              <div className="mb-4">
                <button
                  type="button"
                  onClick={onBackToHome}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F265C] transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Rudi Mwanzo / Back to Homepage
                </button>
              </div>
            )}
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
          </div>
        </div>
      </div>
    </div>
  );
};
