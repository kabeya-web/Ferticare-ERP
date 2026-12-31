import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  History,
  Settings2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  isAlarmAudioUnlocked,
  playAlarmTone,
  unlockAlarmAudioContext,
  type AlarmToneStyle,
  type AlarmUrgency,
} from '../lib/alarmAudio';
import {
  collectAllDueDateAlerts,
  computeSnoozeUntilIso,
  DEFAULT_ALARM_PREFERENCES,
  filterAlertsRequiringNewSound,
  isAlertCurrentlySnoozed,
  type AlarmAlertRecordState,
  type AlarmSoundPreferences,
  type DueDateAlertCategory,
  type DueDateAlertItem,
} from '../lib/dueDateAlarmEngine';
import { formatDate, formatDateTime, todayIsoDate } from '../lib/format';
import type {
  AppointmentQueueItem,
  Customer,
  CustomerOrder,
  Debt,
  DosageFollowUp,
  FollowUpItem,
  NoPurchaseFollowUp,
  Product,
  Sale,
  Tenant,
} from '../types/erp';

interface DueDateAlarmCenterProps {
  userId: string;
  tenant: Tenant | null;
  dosageFollowUps: DosageFollowUp[];
  followUps: FollowUpItem[];
  customers: Customer[];
  sales: Sale[];
  noPurchaseFollowUps: NoPurchaseFollowUp[];
  debts: Debt[];
  appointments: AppointmentQueueItem[];
  products: Product[];
  orders: CustomerOrder[];
  onNavigateTab: (tab: string) => void;
}

const CATEGORY_LABELS: Record<DueDateAlertCategory, string> = {
  dosage_followup: 'Dosage Follow-Up',
  customer_followup: 'Customer Follow-Up',
  pending_approval: 'Pending Approval',
  overdue_debt: 'Payment / Debt',
  appointment: 'Appointment',
  subscription: 'Subscription',
  stock_expiry: 'Stock Expiry',
  pending_order: 'Online Order',
};

function getUrgencyBadge(urgency: AlarmUrgency): { label: string; cls: string } {
  if (urgency === 'overdue') {
    return {
      label: 'Overdue',
      cls: 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800',
    };
  }
  if (urgency === 'due_today') {
    return {
      label: 'Due Today',
      cls: 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800',
    };
  }
  return {
    label: 'Upcoming',
    cls: 'bg-sky-100 dark:bg-sky-950/60 text-sky-900 dark:text-sky-300 border border-sky-200 dark:border-sky-800',
  };
}

export function DueDateAlarmCenter({
  userId,
  tenant,
  dosageFollowUps,
  followUps,
  customers,
  sales,
  noPurchaseFollowUps,
  debts,
  appointments,
  products,
  orders,
  onNavigateTab,
}: DueDateAlarmCenterProps) {
  const storagePrefix = `fc_due_alarms_${userId}_${tenant?.id || 'global'}`;
  const prefsKey = `${storagePrefix}_prefs`;
  const historyKey = `${storagePrefix}_state`;

  const [prefs, setPrefs] = useState<AlarmSoundPreferences>(() => {
    try {
      const raw = localStorage.getItem(prefsKey);
      if (raw) {
        return { ...DEFAULT_ALARM_PREFERENCES, ...(JSON.parse(raw) as Partial<AlarmSoundPreferences>) };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_ALARM_PREFERENCES;
  });

  const [alertStateMap, setAlertStateMap] = useState<Record<string, AlarmAlertRecordState>>(() => {
    try {
      const raw = localStorage.getItem(historyKey);
      if (raw) return JSON.parse(raw) as Record<string, AlarmAlertRecordState>;
    } catch {
      // ignore storage errors
    }
    return {};
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'active' | 'snoozed' | 'history' | 'settings'>('active');
  const [toastAlert, setToastAlert] = useState<DueDateAlertItem | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const soundCooldownRef = useRef<number>(0);

  // Reload state when tenant/user switches
  useEffect(() => {
    try {
      const rawP = localStorage.getItem(prefsKey);
      setPrefs(
        rawP
          ? { ...DEFAULT_ALARM_PREFERENCES, ...(JSON.parse(rawP) as Partial<AlarmSoundPreferences>) }
          : DEFAULT_ALARM_PREFERENCES
      );
      const rawS = localStorage.getItem(historyKey);
      setAlertStateMap(rawS ? (JSON.parse(rawS) as Record<string, AlarmAlertRecordState>) : {});
    } catch {
      // ignore
    }
  }, [prefsKey, historyKey]);

  const persistPrefs = useCallback(
    (next: AlarmSoundPreferences) => {
      setPrefs(next);
      try {
        localStorage.setItem(prefsKey, JSON.stringify(next));
      } catch {
        // ignore
      }
    },
    [prefsKey]
  );

  const persistStateMap = useCallback(
    (updater: (prev: Record<string, AlarmAlertRecordState>) => Record<string, AlarmAlertRecordState>) => {
      setAlertStateMap((prev) => {
        const next = updater(prev);
        // Cap persisted history to most recent 250 entries
        const entries = Object.entries(next);
        const trimmed =
          entries.length > 250
            ? Object.fromEntries(
                entries
                  .sort((a, b) => (b[1].lastUpdatedAt || '').localeCompare(a[1].lastUpdatedAt || ''))
                  .slice(0, 250)
              )
            : next;
        try {
          localStorage.setItem(historyKey, JSON.stringify(trimmed));
        } catch {
          // ignore
        }
        return trimmed;
      });
    },
    [historyKey]
  );

  // Periodic minute ticker so snoozed alerts wake up accurately & date transitions trigger fresh checks
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Unlock browser Web Audio automatically on first user gesture
  useEffect(() => {
    const handleGesture = () => {
      if (!isAlarmAudioUnlocked()) {
        unlockAlarmAudioContext()
          .then((ok) => {
            if (ok) setAutoplayBlocked(false);
          })
          .catch(() => {});
      }
    };
    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }, []);

  const todayIso = useMemo(() => todayIsoDate(), [nowMs]);

  const allDueAlerts = useMemo(
    () =>
      collectAllDueDateAlerts({
        tenant,
        todayIso,
        dosageFollowUps,
        followUps,
        customers,
        sales,
        noPurchaseFollowUps,
        debts,
        appointments,
        products,
        orders,
        upcomingWindowDays: 2,
      }),
    [
      tenant,
      todayIso,
      dosageFollowUps,
      followUps,
      customers,
      sales,
      noPurchaseFollowUps,
      debts,
      appointments,
      products,
      orders,
    ]
  );

  const visibleActiveAlerts = useMemo(() => {
    return allDueAlerts.filter((item) => {
      if (!prefs.includeUpcoming && item.urgency === 'upcoming') return false;
      const rec = alertStateMap[item.id];
      if (!rec) return true;
      if (rec.status === 'acknowledged' || rec.status === 'dismissed') return false;
      if (isAlertCurrentlySnoozed(rec, nowMs)) return false;
      return true;
    });
  }, [allDueAlerts, alertStateMap, prefs.includeUpcoming, nowMs]);

  const snoozedAlerts = useMemo(() => {
    return allDueAlerts.filter((item) => isAlertCurrentlySnoozed(alertStateMap[item.id], nowMs));
  }, [allDueAlerts, alertStateMap, nowMs]);

  const historyRecords = useMemo(() => {
    return Object.values(alertStateMap).sort((a, b) =>
      (b.lastUpdatedAt || '').localeCompare(a.lastUpdatedAt || '')
    );
  }, [alertStateMap]);

  const urgentCount = useMemo(
    () => visibleActiveAlerts.filter((a) => a.urgency === 'overdue' || a.urgency === 'due_today').length,
    [visibleActiveAlerts]
  );

  // Detect newly due/overdue alerts -> show visible toast + play sound (respecting sound prefs, acknowledge & snooze)
  useEffect(() => {
    if (!tenant || visibleActiveAlerts.length === 0) return;
    const needingSound = filterAlertsRequiringNewSound(visibleActiveAlerts, alertStateMap, nowMs);
    if (needingSound.length === 0) return;

    const topAlert = needingSound[0];
    setToastAlert(topAlert);

    const nowIso = new Date(nowMs).toISOString();
    const canPlayNow = prefs.soundEnabled && nowMs - soundCooldownRef.current > 4000;

    if (canPlayNow) {
      soundCooldownRef.current = nowMs;
      playAlarmTone({
        style: prefs.toneStyle,
        urgency: topAlert.urgency,
        volume: prefs.volume,
      })
        .then((res) => {
          if (res.blockedByAutoplay) {
            setAutoplayBlocked(true);
          } else if (res.played) {
            setAutoplayBlocked(false);
          }
        })
        .catch(() => {});
    }

    // Stamp alerts as triggered + soundPlayedAt so they never loop endlessly
    persistStateMap((prev) => {
      const next = { ...prev };
      for (const a of needingSound) {
        const existing = prev[a.id];
        next[a.id] = {
          alertId: a.id,
          status: 'active',
          title: a.title,
          subtitle: a.subtitle,
          category: a.category,
          urgency: a.urgency,
          dueDate: a.dueDate,
          targetTab: a.targetTab,
          firstTriggeredAt: existing?.firstTriggeredAt || nowIso,
          lastUpdatedAt: nowIso,
          soundPlayedAt: nowIso,
        };
      }
      return next;
    });
  }, [tenant, visibleActiveAlerts, alertStateMap, nowMs, prefs.soundEnabled, prefs.toneStyle, prefs.volume, persistStateMap]);

  const handleAcknowledge = (alert: DueDateAlertItem) => {
    const nowIso = new Date().toISOString();
    persistStateMap((prev) => ({
      ...prev,
      [alert.id]: {
        ...(prev[alert.id] || {
          alertId: alert.id,
          title: alert.title,
          subtitle: alert.subtitle,
          category: alert.category,
          urgency: alert.urgency,
          dueDate: alert.dueDate,
          targetTab: alert.targetTab,
          firstTriggeredAt: nowIso,
        }),
        status: 'acknowledged',
        acknowledgedAt: nowIso,
        lastUpdatedAt: nowIso,
      },
    }));
    if (toastAlert?.id === alert.id) setToastAlert(null);
  };

  const handleDismiss = (alert: DueDateAlertItem) => {
    const nowIso = new Date().toISOString();
    persistStateMap((prev) => ({
      ...prev,
      [alert.id]: {
        ...(prev[alert.id] || {
          alertId: alert.id,
          title: alert.title,
          subtitle: alert.subtitle,
          category: alert.category,
          urgency: alert.urgency,
          dueDate: alert.dueDate,
          targetTab: alert.targetTab,
          firstTriggeredAt: nowIso,
        }),
        status: 'dismissed',
        dismissedAt: nowIso,
        lastUpdatedAt: nowIso,
      },
    }));
    if (toastAlert?.id === alert.id) setToastAlert(null);
  };

  const handleSnooze = (alert: DueDateAlertItem, preset: number | 'tomorrow') => {
    const nowIso = new Date().toISOString();
    const snoozedUntil = computeSnoozeUntilIso(preset);
    persistStateMap((prev) => ({
      ...prev,
      [alert.id]: {
        ...(prev[alert.id] || {
          alertId: alert.id,
          title: alert.title,
          subtitle: alert.subtitle,
          category: alert.category,
          urgency: alert.urgency,
          dueDate: alert.dueDate,
          targetTab: alert.targetTab,
          firstTriggeredAt: nowIso,
        }),
        status: 'snoozed',
        snoozedUntil,
        soundPlayedAt: undefined,
        lastUpdatedAt: nowIso,
      },
    }));
    if (toastAlert?.id === alert.id) setToastAlert(null);
  };

  const handleOpenAlert = (alert: DueDateAlertItem) => {
    setDrawerOpen(false);
    setToastAlert(null);
    onNavigateTab(alert.targetTab);
  };

  const handleTestSound = async () => {
    await unlockAlarmAudioContext();
    const res = await playAlarmTone({
      style: prefs.toneStyle,
      urgency: 'overdue',
      volume: prefs.volume,
    });
    setAutoplayBlocked(res.blockedByAutoplay);
  };

  if (!tenant) return null;

  return (
    <>
      {/* Header Trigger Button */}
      <div className="relative flex items-center gap-1">
        <button
          type="button"
          onClick={() => {
            unlockAlarmAudioContext().catch(() => {});
            setDrawerOpen((v) => !v);
          }}
          className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          aria-label="Due-date notifications and alarm center"
          title="Due-Date Alarm Center"
        >
          {prefs.soundEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4 text-slate-400" />}
          {urgentCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono-num flex items-center justify-center">
              {urgentCount > 99 ? '99+' : urgentCount}
            </span>
          )}
        </button>
      </div>

      {/* Visible Non-Blocking Toast Banner for Newly Triggered Due/Overdue Alerts */}
      {toastAlert && !drawerOpen && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-50 w-[min(92vw,390px)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl p-4 space-y-3 no-print"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  toastAlert.urgency === 'overdue'
                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded ${getUrgencyBadge(toastAlert.urgency).cls}`}>
                    {getUrgencyBadge(toastAlert.urgency).label}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {CATEGORY_LABELS[toastAlert.category]}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-1 truncate">
                  {toastAlert.title}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  {toastAlert.subtitle} · Due {formatDate(toastAlert.dueDate)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setToastAlert(null)}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded"
              aria-label="Hide toast"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {autoplayBlocked && prefs.soundEnabled && (
            <button
              type="button"
              onClick={handleTestSound}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-lg"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Tap to enable browser alarm sound
            </button>
          )}

          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => handleOpenAlert(toastAlert)}
              className="px-3 py-1.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
            >
              Open
            </button>
            <button
              type="button"
              onClick={() => handleAcknowledge(toastAlert)}
              className="px-2.5 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg"
            >
              Acknowledge
            </button>
            <button
              type="button"
              onClick={() => handleSnooze(toastAlert, 60)}
              className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg"
            >
              Snooze 1h
            </button>
            <button
              type="button"
              onClick={() => handleDismiss(toastAlert)}
              className="ml-auto px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Full Due-Date Alarm Center Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs no-print">
          <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-md h-full flex flex-col shadow-2xl">
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Due-Date Alarm &amp; Notification Center
                  </h2>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {urgentCount} due/overdue · {visibleActiveAlerts.length} active · {snoozedAlerts.length} snoozed
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => persistPrefs({ ...prefs, soundEnabled: !prefs.soundEnabled })}
                  className={`p-2 rounded-lg border text-xs ${
                    prefs.soundEnabled
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                  }`}
                  title={prefs.soundEnabled ? 'Sound alarms enabled (click to mute)' : 'Sound alarms muted (click to enable)'}
                >
                  {prefs.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Close alarm center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="px-4 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'active', label: `Active (${visibleActiveAlerts.length})` },
                  { id: 'snoozed', label: `Snoozed (${snoozedAlerts.length})` },
                  { id: 'history', label: `History (${historyRecords.length})` },
                  { id: 'settings', label: 'Sound' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`px-3 py-1.5 font-semibold rounded-lg transition-colors ${
                    activeTab === t.id
                      ? 'bg-[#132B67] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {activeTab === 'active' && (
                <>
                  {visibleActiveAlerts.length === 0 ? (
                    <div className="py-12 text-center space-y-2">
                      <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                      <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        All due-date alerts are clear
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Dosage follow-ups, customer care, payments, appointments, subscriptions, and expiring stock are monitored automatically.
                      </p>
                    </div>
                  ) : (
                    visibleActiveAlerts.map((alert) => {
                      const badge = getUrgencyBadge(alert.urgency);
                      return (
                        <div
                          key={alert.id}
                          className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2.5"
                        >
                          <div
                            onClick={() => handleOpenAlert(alert)}
                            className="cursor-pointer space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${badge.cls}`}>
                                {badge.label}
                              </span>
                              <span className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                                {formatDate(alert.dueDate)}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              {alert.title}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300">
                              {CATEGORY_LABELS[alert.category]} · {alert.subtitle}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                            <button
                              type="button"
                              onClick={() => handleOpenAlert(alert)}
                              className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAcknowledge(alert)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg"
                            >
                              <Check className="w-3 h-3" />
                              Acknowledge
                            </button>
                            <select
                              aria-label="Snooze duration"
                              defaultValue=""
                              onChange={(e) => {
                                const val = e.target.value;
                                if (!val) return;
                                handleSnooze(alert, val === 'tomorrow' ? 'tomorrow' : Number(val));
                                e.target.value = '';
                              }}
                              className="px-2 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-700 dark:text-slate-200"
                            >
                              <option value="">Snooze...</option>
                              <option value="15">15 minutes</option>
                              <option value="60">1 hour</option>
                              <option value="240">4 hours</option>
                              <option value="tomorrow">Tomorrow 9:00 AM</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => handleDismiss(alert)}
                              className="ml-auto px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-rose-600"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {activeTab === 'snoozed' && (
                <>
                  {snoozedAlerts.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      No snoozed alerts right now.
                    </div>
                  ) : (
                    snoozedAlerts.map((alert) => {
                      const rec = alertStateMap[alert.id];
                      return (
                        <div
                          key={alert.id}
                          className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {alert.title}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                              <Clock className="w-3 h-3" />
                              Until {rec?.snoozedUntil ? formatDateTime(rec.snoozedUntil) : ''}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300">
                            {alert.subtitle}
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => handleOpenAlert(alert)}
                              className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#132B67] rounded-lg"
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAcknowledge(alert)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 rounded-lg"
                            >
                              Mark Done
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {activeTab === 'history' && (
                <>
                  {historyRecords.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      <History className="w-6 h-6 mx-auto mb-2 text-slate-400" />
                      No past notification history recorded yet.
                    </div>
                  ) : (
                    historyRecords.map((rec) => (
                      <div
                        key={rec.alertId}
                        className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/80 space-y-1 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {rec.title}
                          </span>
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                            {rec.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {rec.subtitle} · Due {formatDate(rec.dueDate)}
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-400">
                          Triggered {formatDateTime(rec.firstTriggeredAt)}
                          {rec.acknowledgedAt ? ` · Ack ${formatDateTime(rec.acknowledgedAt)}` : ''}
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}

              {activeTab === 'settings' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Settings2 className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                          Audible Due-Date Alarms
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Play an alarm chime when any task, dosage follow-up, debt, appointment, or subscription becomes due or overdue.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={prefs.soundEnabled}
                        onChange={(e) => persistPrefs({ ...prefs, soundEnabled: e.target.checked })}
                        className="w-4 h-4 accent-[#132B67]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Alarm Volume</span>
                        <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {Math.round(prefs.volume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        value={Math.round(prefs.volume * 100)}
                        onChange={(e) =>
                          persistPrefs({ ...prefs, volume: Math.max(0.1, Number(e.target.value) / 100) })
                        }
                        className="w-full accent-[#132B67]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Alarm Tone Style
                      </label>
                      <select
                        value={prefs.toneStyle}
                        onChange={(e) =>
                          persistPrefs({ ...prefs, toneStyle: e.target.value as AlarmToneStyle })
                        }
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                      >
                        <option value="gentle_chime">Gentle Chime (Recommended)</option>
                        <option value="clinical_pulse">Clinical Pulse</option>
                        <option value="classic_bell">Classic Bell</option>
                      </select>
                    </div>

                    <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                      <span>Show Upcoming items (next 2 days) in list</span>
                      <input
                        type="checkbox"
                        checked={prefs.includeUpcoming}
                        onChange={(e) => persistPrefs({ ...prefs, includeUpcoming: e.target.checked })}
                        className="w-4 h-4 accent-[#132B67]"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={handleTestSound}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                    >
                      <Volume2 className="w-4 h-4" />
                      Test Alarm Sound
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
