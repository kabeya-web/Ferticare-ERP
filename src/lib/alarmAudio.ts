/**
 * Web Audio API Alarm Sound Synthesizer for FERTICARE ERP Due-Date Notifications.
 * - Zero external audio assets required (works reliably offline and on desktop/mobile browsers).
 * - Handles browser autoplay restrictions gracefully via unlock state tracking.
 * - Supports 3 pleasant, distinct professional notification tones + volume control.
 */

export type AlarmToneStyle = 'gentle_chime' | 'clinical_pulse' | 'classic_bell';
export type AlarmUrgency = 'overdue' | 'due_today' | 'upcoming';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContextClass(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext || win.webkitAudioContext || null;
}

export function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextClass();
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function isAlarmAudioSupported(): boolean {
  return getAudioContextClass() !== null;
}

export function isAlarmAudioUnlocked(): boolean {
  if (!sharedAudioCtx) return false;
  return sharedAudioCtx.state === 'running';
}

export async function unlockAlarmAudioContext(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

interface ToneNote {
  freq: number;
  startSec: number;
  durSec: number;
  type: OscillatorType;
  gainScale?: number;
}

function getNotesForStyle(style: AlarmToneStyle, urgency: AlarmUrgency): ToneNote[] {
  if (style === 'clinical_pulse') {
    if (urgency === 'overdue') {
      return [
        { freq: 880, startSec: 0, durSec: 0.14, type: 'sine', gainScale: 1 },
        { freq: 1046.5, startSec: 0.17, durSec: 0.14, type: 'sine', gainScale: 1 },
        { freq: 880, startSec: 0.36, durSec: 0.14, type: 'sine', gainScale: 0.9 },
        { freq: 1174.66, startSec: 0.53, durSec: 0.24, type: 'sine', gainScale: 1 },
      ];
    }
    return [
      { freq: 659.25, startSec: 0, durSec: 0.16, type: 'sine', gainScale: 0.95 },
      { freq: 880, startSec: 0.2, durSec: 0.24, type: 'sine', gainScale: 1 },
    ];
  }

  if (style === 'classic_bell') {
    if (urgency === 'overdue') {
      return [
        { freq: 1046.5, startSec: 0, durSec: 0.32, type: 'triangle', gainScale: 1 },
        { freq: 1318.5, startSec: 0.02, durSec: 0.28, type: 'sine', gainScale: 0.5 },
        { freq: 1046.5, startSec: 0.38, durSec: 0.42, type: 'triangle', gainScale: 1 },
        { freq: 1567.98, startSec: 0.4, durSec: 0.38, type: 'sine', gainScale: 0.55 },
      ];
    }
    return [
      { freq: 987.77, startSec: 0, durSec: 0.4, type: 'triangle', gainScale: 0.95 },
      { freq: 1318.51, startSec: 0.03, durSec: 0.36, type: 'sine', gainScale: 0.45 },
    ];
  }

  // Default: gentle_chime
  if (urgency === 'overdue') {
    return [
      { freq: 587.33, startSec: 0, durSec: 0.18, type: 'sine', gainScale: 0.9 },
      { freq: 783.99, startSec: 0.19, durSec: 0.18, type: 'sine', gainScale: 0.95 },
      { freq: 987.77, startSec: 0.38, durSec: 0.3, type: 'sine', gainScale: 1 },
    ];
  }
  return [
    { freq: 523.25, startSec: 0, durSec: 0.2, type: 'sine', gainScale: 0.85 },
    { freq: 659.25, startSec: 0.2, durSec: 0.28, type: 'sine', gainScale: 0.95 },
  ];
}

export async function playAlarmTone(params: {
  style?: AlarmToneStyle;
  urgency?: AlarmUrgency;
  volume?: number; // 0.0 to 1.0
}): Promise<{ played: boolean; blockedByAutoplay: boolean }> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    return { played: false, blockedByAutoplay: false };
  }

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  } catch {
    return { played: false, blockedByAutoplay: true };
  }

  if (ctx.state !== 'running') {
    return { played: false, blockedByAutoplay: true };
  }

  const vol = Math.max(0.05, Math.min(1, Number(params.volume ?? 0.7)));
  const notes = getNotesForStyle(params.style || 'gentle_chime', params.urgency || 'due_today');
  const now = ctx.currentTime + 0.02;

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.type;
    osc.frequency.setValueAtTime(n.freq, now + n.startSec);

    const peak = Math.max(0.01, Math.min(0.42, vol * 0.34 * (n.gainScale ?? 1)));
    gain.gain.setValueAtTime(0.0001, now + n.startSec);
    gain.gain.exponentialRampToValueAtTime(peak, now + n.startSec + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + n.startSec + n.durSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + n.startSec);
    osc.stop(now + n.startSec + n.durSec + 0.03);
  }

  return { played: true, blockedByAutoplay: false };
}
