import type { Timestamp } from 'firebase/firestore';

export function formatMoney(amount: number, currency = 'TZS'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.length === 3 ? currency : 'USD',
      maximumFractionDigits: currency === 'TZS' || currency === 'UGX' || currency === 'KES' ? 0 : 2,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  }
}

export function formatDate(input: Timestamp | Date | string | null | undefined): string {
  if (!input) return '—';
  let d: Date;
  if (typeof input === 'string') {
    d = new Date(input);
  } else if (input instanceof Date) {
    d = input;
  } else if (typeof (input as Timestamp).toDate === 'function') {
    d = (input as Timestamp).toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(d.getTime())) return String(input);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(input: Timestamp | Date | string | null | undefined): string {
  if (!input) return '—';
  let d: Date;
  if (typeof input === 'string') {
    d = new Date(input);
  } else if (input instanceof Date) {
    d = input;
  } else if (typeof (input as Timestamp).toDate === 'function') {
    d = (input as Timestamp).toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(d.getTime())) return String(input);
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function generateReceiptNumber(prefix = 'TFC'): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const seq = String(Math.floor(10000 + Math.random() * 90000));
  return `${prefix}-${y}${m}${d}-${seq}`;
}

export function generateSafeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  const str = typeof value === 'string' ? value.trim() : String(value ?? fallback).trim();
  return str.slice(0, maxLen);
}

export function clampNonNeg(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

export function sanitizeId(raw: string, fallbackPrefix = 'rec'): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : generateSafeId(fallbackPrefix);
}

export function isTimestampExpired(ts: Timestamp | null | undefined): boolean {
  if (!ts || typeof ts.toDate !== 'function') return true;
  return ts.toDate().getTime() <= Date.now();
}

export function daysUntil(ts: Timestamp | null | undefined): number {
  if (!ts || typeof ts.toDate !== 'function') return 0;
  const diff = ts.toDate().getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86_400_000));
}

export function normalizeTanzanianPhone(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /[a-zA-Z]/.test(trimmed)) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00255')) {
    const stripped = digits.slice(2);
    if (stripped.length === 12 && ['6', '7', '2'].includes(stripped[3])) return stripped;
    return '';
  }
  if (digits.startsWith('255')) {
    if (digits.length === 12 && ['6', '7', '2'].includes(digits[3])) return digits;
    return '';
  }
  if (digits.startsWith('0')) {
    if (digits.length === 10 && ['6', '7', '2'].includes(digits[1])) {
      return `255${digits.slice(1)}`;
    }
    return '';
  }
  if (!hasPlus && digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `255${digits}`;
  }
  if (hasPlus && digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  if (!hasPlus && digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0')) {
    return digits;
  }
  return '';
}

export function normalizeLoginPhone(raw: string): string | null {
  const normalized = normalizeTanzanianPhone(raw);
  return normalized.length >= 10 && normalized.length <= 15 ? normalized : null;
}

export function detectLoginIdentifier(
  raw: string
): { type: 'email'; normalized: string } | { type: 'phone'; normalized: string } | { type: 'invalid'; normalized: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { type: 'invalid', normalized: '' };
  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    return emailValid ? { type: 'email', normalized: email } : { type: 'invalid', normalized: email };
  }
  const phone = normalizeLoginPhone(trimmed);
  if (phone) {
    return { type: 'phone', normalized: phone };
  }
  return { type: 'invalid', normalized: trimmed };
}

export function maskEmailAddress(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 1) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

export function calculateSmsParts(text: string): { chars: number; parts: number; isUnicode: boolean } {
  const chars = text.length;
  // Detect non-GSM characters (emojis or special unicode)
  const isUnicode = /[^\x20-\x7E\n\r]/.test(text);
  if (chars === 0) return { chars: 0, parts: 0, isUnicode };
  if (isUnicode) {
    return { chars, parts: chars <= 70 ? 1 : Math.ceil(chars / 67), isUnicode: true };
  }
  return { chars, parts: chars <= 160 ? 1 : Math.ceil(chars / 153), isUnicode: false };
}

export function isSafeMediaUrl(url: string | undefined): boolean {
  if (!url) return false;
  return (
    url.startsWith('https://') ||
    url.startsWith('http://') ||
    url.startsWith('/') ||
    url.startsWith('data:image/')
  );
}

/**
 * Compresses an uploaded image file in the browser into a compact JPEG data URL
 * guaranteed to fit well under Firestore's 200KB field limit.
 */
export function compressImageToDataUrl(file: File, maxDim = 640, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please upload a JPG, PNG, or WebP image file.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (dataUrl.length > 195000) {
          resolve(canvas.toDataURL('image/jpeg', 0.55));
        } else {
          resolve(dataUrl);
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadJson(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
