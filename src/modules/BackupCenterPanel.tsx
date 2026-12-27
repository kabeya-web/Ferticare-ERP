import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Eye,
  HardDrive,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { formatDateTime } from '../lib/format';
import type { BackupManifestEntry, Tenant } from '../types/erp';

interface BackupCenterPanelProps {
  tenants: Tenant[];
}

interface BackupStatusResp {
  storageDir: string;
  encryption: string;
  usingCustomEncryptionKey: boolean;
  backupCount: number;
  latestBackup: BackupManifestEntry | null;
  ephemeralDiskWarning: boolean;
  config: {
    intervalMinutes: number;
    retentionCount: number;
    autoScheduleEnabled: boolean;
    lastScheduledAttemptAt: string;
    lastScheduledNote: string;
  };
}

interface PreviewSummary {
  backupId: string;
  createdAt: string;
  verified: boolean;
  tenants: Array<{
    tenantId: string;
    tenantName: string;
    modules: Record<string, number>;
  }>;
}

export const BackupCenterPanel: React.FC<BackupCenterPanelProps> = ({ tenants }) => {
  const [status, setStatus] = useState<BackupStatusResp | null>(null);
  const [backups, setBackups] = useState<BackupManifestEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [intervalMinutes, setIntervalMinutes] = useState(5);
  const [retentionCount, setRetentionCount] = useState(30);
  const [autoScheduleEnabled, setAutoScheduleEnabled] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Preview & Restore Modal
  const [previewData, setPreviewData] = useState<PreviewSummary | null>(null);
  const [restoreTenantId, setRestoreTenantId] = useState('');
  const [restoreModules, setRestoreModules] = useState<string[]>([]);
  const [preserveNewer, setPreserveNewer] = useState(true);
  const [restoring, setRestoring] = useState(false);

  const authFetch = useCallback(async (url: string, init?: RequestInit) => {
    const user = auth.currentUser;
    if (!user) throw new Error('Not authenticated.');
    const token = await user.getIdToken();
    return fetch(url, {
      ...init,
      headers: {
        ...(init?.headers || {}),
        Authorization: `Bearer ${token}`,
      },
    });
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [stResp, listResp] = await Promise.all([
        authFetch('/api/admin/backups/status'),
        authFetch('/api/admin/backups/list'),
      ]);
      if (stResp.ok) {
        const stJson = (await stResp.json()) as BackupStatusResp;
        setStatus(stJson);
        setIntervalMinutes(stJson.config.intervalMinutes);
        setRetentionCount(stJson.config.retentionCount);
        setAutoScheduleEnabled(stJson.config.autoScheduleEnabled);
      }
      if (listResp.ok) {
        const listJson = (await listResp.json()) as { backups: BackupManifestEntry[] };
        setBackups(listJson.backups || []);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load backup center status.',
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Scheduled background snapshot runner while Super Admin Backup Center is active
  useEffect(() => {
    if (!autoScheduleEnabled || intervalMinutes < 5) return;
    const ms = intervalMinutes * 60 * 1000;
    const timer = window.setInterval(async () => {
      try {
        const resp = await authFetch('/api/admin/backups/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tenantId: '' }),
        });
        if (resp.ok) {
          await loadData();
        }
      } catch {
        // Silent retry next cycle
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [autoScheduleEnabled, intervalMinutes, authFetch, loadData]);

  const handleRunBackup = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const resp = await authFetch('/api/admin/backups/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: selectedTenantId }),
      });
      const json = (await resp.json()) as { ok?: boolean; backup?: BackupManifestEntry; error?: string };
      if (!resp.ok || !json.backup) throw new Error(json.error || 'Backup failed.');
      setBanner({
        type: 'success',
        text: `Encrypted AES-256-GCM backup "${json.backup.id}" created (${json.backup.documentsCount} records, SHA-256 verified).`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Backup failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await authFetch('/api/admin/backups/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intervalMinutes, retentionCount, autoScheduleEnabled }),
      });
      if (!resp.ok) throw new Error('Could not save backup configuration.');
      setBanner({ type: 'success', text: 'Backup schedule and retention policy saved.' });
      await loadData();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (backupId: string) => {
    setBusy(true);
    try {
      const resp = await authFetch(`/api/admin/backups/${encodeURIComponent(backupId)}/verify`, {
        method: 'POST',
      });
      const json = (await resp.json()) as { verified?: boolean; checksumSha256?: string; error?: string };
      if (!resp.ok || !json.verified) {
        throw new Error(json.error || 'Archive integrity check FAILED.');
      }
      setBanner({
        type: 'success',
        text: `Integrity verified for ${backupId}: AES-256-GCM decryption & SHA-256 checksum (${json.checksumSha256?.slice(0, 16)}…) passed.`,
      });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Verification failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (b: BackupManifestEntry) => {
    try {
      const resp = await authFetch(`/api/admin/backups/${encodeURIComponent(b.id)}/download`);
      if (!resp.ok) throw new Error('Download failed.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = b.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Download failed.' });
    }
  };

  const handleOpenPreview = async (backupId: string) => {
    setBusy(true);
    try {
      const resp = await authFetch(`/api/admin/backups/${encodeURIComponent(backupId)}/preview`, {
        method: 'POST',
      });
      const json = (await resp.json()) as PreviewSummary & { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Preview failed.');
      setPreviewData(json);
      const firstTenant = json.tenants[0];
      setRestoreTenantId(firstTenant?.tenantId || '');
      setRestoreModules(firstTenant ? Object.keys(firstTenant.modules).filter((m) => firstTenant.modules[m] > 0) : []);
      setPreserveNewer(true);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Preview failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!previewData) return;
    setRestoring(true);
    try {
      const resp = await authFetch(
        `/api/admin/backups/${encodeURIComponent(previewData.backupId)}/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantId: restoreTenantId,
            modules: restoreModules,
            preserveNewer,
          }),
        }
      );
      const json = (await resp.json()) as {
        restoredDocs?: number;
        skippedNewerDocs?: number;
        failedDocs?: number;
        error?: string;
      };
      if (!resp.ok) throw new Error(json.error || 'Restore failed.');
      setBanner({
        type: 'success',
        text: `Restore complete from ${previewData.backupId}: ${json.restoredDocs ?? 0} restored, ${json.skippedNewerDocs ?? 0} newer live records preserved, ${json.failedDocs ?? 0} errors. Audit log written.`,
      });
      setPreviewData(null);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Restore failed.' });
    } finally {
      setRestoring(false);
    }
  };

  const selectedPreviewTenant = previewData?.tenants.find((t) => t.tenantId === restoreTenantId);

  return (
    <div className="space-y-6">
      {/* Status Banner */}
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

      {/* Honest Storage & Architecture Notice */}
      <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs space-y-1.5">
        <div className="font-bold text-[#0F2557] dark:text-sky-200 flex items-center gap-2">
          <Lock className="w-4 h-4" />
          Encrypted Off-Firestore Backup Center ({status?.encryption || 'AES-256-GCM + SHA-256'})
        </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
          Archives are encrypted with AES-256-GCM, verified via SHA-256 checksums, and written outside Firestore to{' '}
          <code className="font-mono bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded">{status?.storageDir || '.backups'}</code>.
          {status?.ephemeralDiskWarning && (
            <span className="text-amber-700 dark:text-amber-300 font-semibold">
              {' '}Note: Cloud Run container local disks reset on redeploy — configure BACKUP_STORAGE_DIR on persistent storage or download .fcbak archives regularly for off-site safekeeping.
            </span>
          )}
        </p>
      </div>

      {/* Controls Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-[#132B67]" />
              Run Manual Encrypted Backup
            </h3>
            <button
              type="button"
              onClick={() => void loadData()}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={selectedTenantId}
              onChange={(e) => setSelectedTenantId(e.target.value)}
              className="sm:col-span-2 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="">Full Platform Backup (All {tenants.length} Shops + Platform Data)</option>
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  Single Shop Only: {t.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={handleRunBackup}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              <Play className="w-3.5 h-3.5" />
              {busy ? 'Backing up...' : 'Run Backup Now'}
            </button>
          </div>
        </div>

        <form
          onSubmit={handleSaveConfig}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#132B67]" />
            Schedule &amp; Retention Policy
          </h3>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Interval (minutes)
              </label>
              <input
                type="number"
                min={5}
                max={1440}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Math.max(5, Number(e.target.value) || 5))}
                className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Max Archives Kept
              </label>
              <input
                type="number"
                min={5}
                max={200}
                value={retentionCount}
                onChange={(e) => setRetentionCount(Math.max(5, Number(e.target.value) || 30))}
                className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoScheduleEnabled}
                onChange={(e) => setAutoScheduleEnabled(e.target.checked)}
                className="rounded text-[#132B67]"
              />
              Auto-snapshot while admin console open
            </label>
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
            >
              Save Policy
            </button>
          </div>
        </form>
      </div>

      {/* Backups Archive Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Stored Encrypted Backups ({backups.length})
          </h3>
        </div>
        {backups.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No encrypted backups created yet. Click &ldquo;Run Backup Now&rdquo; above to generate your first AES-256-GCM snapshot.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Backup ID</th>
                  <th className="px-4 py-3">Scope / Shop</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Records</th>
                  <th className="px-4 py-3 text-right">Size</th>
                  <th className="px-4 py-3">SHA-256</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {backups.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                      {b.id}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{b.tenantName}</div>
                      <div className="text-[10px] text-slate-500 uppercase">{b.scope.replace('_', ' ')}</div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatDateTime(b.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold">
                      {(b.documentsCount || 0).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-slate-500">
                      {(b.sizeBytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="px-4 py-3 font-mono-num text-[10px] text-slate-500">
                      {(b.sha256 || '').slice(0, 12)}…
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleVerify(b.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-emerald-700 rounded-lg"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Verify
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(b)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-sky-50 text-[#132B67] rounded-lg"
                        >
                          <Download className="w-3 h-3" />
                          .fcbak
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleOpenPreview(b.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-[#132B67] text-white rounded-lg"
                        >
                          <Eye className="w-3 h-3" />
                          Preview &amp; Restore
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Preview & Selective Restore Modal */}
      {previewData && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-[#132B67]" />
                  Preview &amp; Safe Selective Restore
                </h3>
                <div className="text-[11px] font-mono-num text-slate-500">
                  {previewData.backupId} · Checksum {previewData.verified ? 'VERIFIED' : 'FAILED'}
                </div>
              </div>
              <button type="button" onClick={() => setPreviewData(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Target Shop to Restore</label>
              <select
                value={restoreTenantId}
                onChange={(e) => {
                  const tid = e.target.value;
                  setRestoreTenantId(tid);
                  const found = previewData.tenants.find((t) => t.tenantId === tid);
                  setRestoreModules(
                    found ? Object.keys(found.modules).filter((m) => found.modules[m] > 0) : []
                  );
                }}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                {previewData.tenants.map((t) => (
                  <option key={t.tenantId} value={t.tenantId}>
                    {t.tenantName} ({Object.values(t.modules).reduce((a, b) => a + b, 0)} docs)
                  </option>
                ))}
              </select>
            </div>

            {selectedPreviewTenant && (
              <div className="space-y-2">
                <div className="text-xs font-semibold">Select Modules to Restore:</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  {Object.entries(selectedPreviewTenant.modules).map(([mod, count]) => (
                    <label key={mod} className="flex items-center justify-between gap-1.5 text-[11px] cursor-pointer">
                      <span className="flex items-center gap-1.5 truncate">
                        <input
                          type="checkbox"
                          checked={restoreModules.includes(mod)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setRestoreModules((prev) => [...prev, mod]);
                            } else {
                              setRestoreModules((prev) => prev.filter((x) => x !== mod));
                            }
                          }}
                          className="rounded text-[#132B67]"
                        />
                        <span className="truncate">{mod}</span>
                      </span>
                      <span className="font-mono-num text-slate-500">{count}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <label className="flex items-start gap-2 text-xs p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 cursor-pointer">
              <input
                type="checkbox"
                checked={preserveNewer}
                onChange={(e) => setPreserveNewer(e.target.checked)}
                className="mt-0.5 rounded text-emerald-600"
              />
              <span>
                <strong>Preserve Newer Live Records (Recommended):</strong> Never overwrite a live Firestore document whose timestamp is newer than the backup snapshot.
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={restoring}
                onClick={() => setPreviewData(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoring || !restoreTenantId || restoreModules.length === 0}
                onClick={handleConfirmRestore}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 rounded-xl"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${restoring ? 'animate-spin' : ''}`} />
                {restoring ? 'Restoring...' : `Restore ${restoreModules.length} Module(s)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
