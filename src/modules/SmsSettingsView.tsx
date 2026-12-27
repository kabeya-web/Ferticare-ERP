import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import { formatDateTime } from '../lib/format';
import type { PlatformSettings, SmsConfig, Tenant } from '../types/erp';

interface SmsSettingsViewProps {
  tenant: Tenant;
  smsConfig: SmsConfig | null;
  platformSettings: PlatformSettings;
  isOwner: boolean;
  onRefresh: () => Promise<void>;
}

export function SmsSettingsView({
  tenant,
  smsConfig,
  platformSettings,
  isOwner,
  onRefresh,
}: SmsSettingsViewProps) {
  const [senderId, setSenderId] = useState(smsConfig?.senderId || '');
  const [apiToken, setApiToken] = useState('');
  const [costPerPart, setCostPerPart] = useState(String(smsConfig?.costPerPart ?? 25));
  const [sendingEnabled, setSendingEnabled] = useState(Boolean(smsConfig?.sendingEnabled));
  const [usePlatformService, setUsePlatformService] = useState(Boolean(smsConfig?.usePlatformService));

  const [testPhone, setTestPhone] = useState(tenant.phone || '');
  const [testMessage, setTestMessage] = useState(`Test SMS from ${tenant.name} via FertiCare ERP.`);

  const [saving, setSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setSenderId(smsConfig?.senderId || '');
    setCostPerPart(String(smsConfig?.costPerPart ?? 25));
    setSendingEnabled(Boolean(smsConfig?.sendingEnabled));
    setUsePlatformService(Boolean(smsConfig?.usePlatformService));
  }, [smsConfig]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const user = auth.currentUser;
    if (!user) return;

    setSaving(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ saved?: boolean; error?: string }>('/api/sms/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          senderId: senderId.trim(),
          apiToken: apiToken.trim(),
          costPerPart: Number(costPerPart) || 0,
          sendingEnabled,
          usePlatformService: platformSettings.platformSmsEnabled ? usePlatformService : false,
        }),
      });
      if (!res.ok) {
        setBanner({ type: 'error', text: res.error || 'Failed to save SMS API configuration.' });
        return;
      }
      setApiToken('');
      setBanner({
        type: 'success',
        text: 'SMS API settings saved securely. Your API token is encrypted at rest and never returned to the browser.',
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Network error.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (!isOwner) return;
    const user = auth.currentUser;
    if (!user) return;
    setTestingConn(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{
        connected?: boolean;
        balance?: string;
        endpointUsed?: string;
        authMode?: string;
        error?: string;
      }>('/api/sms/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ tenantId: tenant.id }),
      });
      if (!res.ok || !res.data?.connected) {
        setBanner({ type: 'error', text: res.error || res.data?.error || 'NextSMS connection check failed.' });
      } else {
        const meta = [res.data.endpointUsed, res.data.authMode].filter(Boolean).join(' · ');
        setBanner({
          type: 'success',
          text: `Connected to NextSMS! Live balance: ${res.data.balance || 'Verified'}${meta ? ` (${meta})` : ''}.`,
        });
      }
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Connection test error.' });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSendTestSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const user = auth.currentUser;
    if (!user) return;
    if (!testPhone.trim()) {
      setBanner({ type: 'error', text: 'Enter a recipient phone number for the test SMS.' });
      return;
    }

    setSendingTest(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{
        success?: boolean;
        sent?: boolean;
        status?: string;
        messageId?: string;
        to?: string;
        senderId?: string;
        endpointUsed?: string;
        error?: string;
      }>('/api/sms/send-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          toPhone: testPhone.trim(),
          message: testMessage.trim(),
          requestId: generateRequestId('shop_test'),
        }),
      });
      const accepted = res.ok && Boolean(res.data?.success || res.data?.sent);
      if (!accepted) {
        setBanner({
          type: 'error',
          text: res.error || res.data?.error || 'Test SMS failed.',
        });
      } else {
        const refPart = res.data?.messageId ? ` · Ref: ${res.data.messageId}` : '';
        const statusLabel = res.data?.status === 'delivered' ? 'delivered' : 'submitted to NextSMS';
        setBanner({
          type: 'success',
          text: `Test SMS ${statusLabel} for ${res.data?.to || testPhone.trim()} (Sender: ${res.data?.senderId || senderId || 'Configured'}${refPart}).`,
        });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Test SMS network error.' });
    } finally {
      setSendingTest(false);
    }
  };

  if (!isOwner) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
        <KeyRound className="w-8 h-8 text-slate-400 mx-auto mb-2" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Administrator Access Required</h2>
        <p className="text-xs text-slate-500 mt-1">
          Only the shop owner can view or update NextSMS API credentials.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-erp-in max-w-4xl">
      <ErpPageHero
        eyebrow="NEXTSMS API V2 INTEGRATION"
        title="My SMS API Settings"
        subtitle={`Connect your own NextSMS API v2 account for real customer SMS delivery from ${tenant.name}.`}
        icon={<KeyRound className="w-4 h-4 text-white" />}
        actions={
          <button
            type="button"
            disabled={testingConn}
            onClick={handleTestConnection}
            className="erp-btn-hero-primary disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${testingConn ? 'animate-spin' : ''}`} />
            {testingConn ? 'Checking...' : 'Test Connection'}
          </button>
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
          <button type="button" onClick={() => setBanner(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Connection Status KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label="SMS Provider"
          value="NextSMS v2"
          sub={smsConfig?.senderId ? `Sender ID: ${smsConfig.senderId}` : 'Sender ID not configured'}
          icon={<Send className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Account Status"
          value={smsConfig?.accountStatus || 'Not Configured'}
          sub={smsConfig?.sendingEnabled ? 'Live sending enabled' : 'Sending currently paused'}
          icon={<ShieldCheck className="w-5 h-5" />}
          tone={smsConfig?.sendingEnabled ? 'emerald' : 'amber'}
        />
        <ErpStatCard
          label="Live Balance"
          value={smsConfig?.lastBalance || '—'}
          sub="Synced directly from NextSMS"
          icon={<Wallet className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="Last Verified"
          value={smsConfig?.lastCheckedAt ? formatDateTime(smsConfig.lastCheckedAt) : 'Never'}
          sub="Click Test Connection to refresh"
          icon={<RefreshCw className="w-5 h-5" />}
          tone="navy"
        />
      </div>

      {/* Main Credentials Form */}
      <form
        onSubmit={handleSaveConfig}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-5"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
          <ShieldCheck className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
          NextSMS Credentials & Controls
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Approved Sender ID *
            </label>
            <input
              type="text"
              maxLength={40}
              value={senderId}
              onChange={(e) => setSenderId(e.target.value)}
              placeholder="e.g. MYPHARMACY"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Must match a Sender ID approved on your NextSMS account (max 11 alphanumeric chars recommended).
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Cost per SMS part ({tenant.currency})
            </label>
            <input
              type="number"
              min={0}
              step="1"
              value={costPerPart}
              onChange={(e) => setCostPerPart(e.target.value)}
              className="w-full px-3.5 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Used for campaign budget estimates in SMS Center.
            </p>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            NextSMS API v2 Bearer Token {smsConfig?.hasToken ? '(Saved — enter new token only to rotate)' : '*'}
          </label>
          <input
            type="password"
            autoComplete="new-password"
            value={apiToken}
            onChange={(e) => setApiToken(e.target.value)}
            placeholder={
              smsConfig?.hasToken
                ? '•••••••••••••••••••••••• (leave blank to keep saved token)'
                : 'Paste your NextSMS API v2 Bearer Token'
            }
            className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Write-only: tokens are encrypted server-side with AES-256-GCM and never exposed back to browsers.
          </p>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={sendingEnabled}
              onChange={(e) => setSendingEnabled(e.target.checked)}
              className="mt-0.5 rounded text-[#132B67]"
            />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">Enable live SMS sending</div>
              <div className="text-[11px] text-slate-500">
                Allow authorized staff to dispatch real SMS campaigns and reminders through NextSMS.
              </div>
            </div>
          </label>

          <label
            className={`flex items-start gap-3 ${
              platformSettings.platformSmsEnabled ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              disabled={!platformSettings.platformSmsEnabled}
              checked={platformSettings.platformSmsEnabled && usePlatformService}
              onChange={(e) => setUsePlatformService(e.target.checked)}
              className="mt-0.5 rounded text-[#132B67]"
            />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Use Platform SMS Service
              </div>
              <div className="text-[11px] text-slate-500">
                {platformSettings.platformSmsEnabled
                  ? 'Route SMS through the platform NextSMS gateway instead of your shop token.'
                  : 'Currently disabled by the Platform Administrator. Use your own NextSMS API token above.'}
              </div>
            </div>
          </label>
        </div>

        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl shadow-sm"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save SMS Settings'}
          </button>
        </div>
      </form>

      {/* Send Live Test SMS */}
      <form
        onSubmit={handleSendTestSms}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4"
      >
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Send className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
          Send Real Test SMS
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Test phone number
            </label>
            <input
              type="tel"
              required
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="0712345678"
              className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Test message
            </label>
            <input
              type="text"
              required
              value={testMessage}
              onChange={(e) => setTestMessage(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
        </div>
        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={sendingTest}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl shadow-xs"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingTest ? 'Sending Test...' : 'Send Test SMS'}
          </button>
        </div>
      </form>

      {/* Billing & Delivery Transparency Notice */}
      <div className="p-4 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
        <strong>SMS Billing Notice:</strong> SMS credits are billed directly by NextSMS (Tanzania) to your NextSMS account. FertiCare ERP never fakes delivery statuses — every dispatch calls NextSMS API v2 live and logs the real delivery or rejection response.
      </div>
    </div>
  );
}
