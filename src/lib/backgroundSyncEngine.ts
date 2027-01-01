import { collection, getDocs, limit, orderBy, query, Timestamp, where } from 'firebase/firestore';
import { db } from './firebase';

/**
 * Silent 5-second incremental background synchronization engine.
 *
 * Design principles:
 * 1. Runs silently in the background every 5 seconds while the browser tab is active & online.
 * 2. Fetches ONLY documents whose `updatedAt > lastWatermark` (incremental delta sync — zero full-collection reloads).
 * 3. Never triggers loading spinners, "Syncing..." banners, or UI flickers.
 * 4. Separates lightweight operational sync cleanly from scheduled/manual encrypted backups.
 * 5. Provides an idempotent retry queue in localStorage for offline/transient failed writes so records are never duplicated.
 */

export const BACKGROUND_SYNC_INTERVAL_MS = 5000;
const RETRY_QUEUE_STORAGE_KEY = 'ferticare_silent_retry_queue_v1';

export interface IncrementalDeltaPayload {
  sales: Array<Record<string, unknown> & { id: string }>;
  products: Array<Record<string, unknown> & { id: string }>;
  expenses: Array<Record<string, unknown> & { id: string }>;
  debts: Array<Record<string, unknown> & { id: string }>;
  customers: Array<Record<string, unknown> & { id: string }>;
  hasChanges: boolean;
  watermarkMs: number;
}

export interface QueuedRetryOperation {
  operationId: string;
  tenantId: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'PUT';
  body: Record<string, unknown>;
  createdAtIso: string;
  attempts: number;
}

/**
 * Merges newly changed incremental records into an existing in-memory list by `id`
 * without duplicating entries or disturbing unchanged object references.
 */
export function mergeIncrementalRecordsById<T extends { id: string }>(
  existing: T[],
  deltas: T[],
  prependNew = true
): { merged: T[]; changed: boolean } {
  if (!deltas || deltas.length === 0) {
    return { merged: existing, changed: false };
  }
  const indexById = new Map<string, number>();
  existing.forEach((item, idx) => indexById.set(item.id, idx));

  const next = [...existing];
  const brandNew: T[] = [];

  for (const delta of deltas) {
    const idx = indexById.get(delta.id);
    if (idx !== undefined) {
      next[idx] = delta;
    } else {
      brandNew.push(delta);
    }
  }

  const merged = prependNew ? [...brandNew, ...next] : [...next, ...brandNew];
  return { merged, changed: true };
}

async function fetchIncrementalCollection(
  tenantId: string,
  subcollection: string,
  sinceMs: number,
  maxBatch = 60
): Promise<Array<Record<string, unknown> & { id: string }>> {
  const sinceTs = Timestamp.fromMillis(Math.max(0, sinceMs - 1500));
  const q = query(
    collection(db, 'tenants', tenantId, subcollection),
    where('updatedAt', '>', sinceTs),
    orderBy('updatedAt', 'desc'),
    limit(maxBatch)
  );
  const snap = await getDocs(q);
  if (snap.empty) return [];
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
}

function maxTimestampMsFromDocs(
  docs: Array<Record<string, unknown>>,
  fallbackMs: number
): number {
  let maxMs = fallbackMs;
  for (const d of docs) {
    const ts = d.updatedAt as { toMillis?: () => number } | undefined;
    if (ts && typeof ts.toMillis === 'function') {
      const ms = ts.toMillis();
      if (ms > maxMs) maxMs = ms;
    }
  }
  return maxMs;
}

export async function runSilentIncrementalSync(
  tenantId: string,
  lastWatermarkMs: number
): Promise<IncrementalDeltaPayload> {
  const nowMs = Date.now();
  const safeSinceMs = lastWatermarkMs > 0 ? lastWatermarkMs : nowMs;

  const safeFetch = (subcollection: string, maxBatch: number) =>
    fetchIncrementalCollection(tenantId, subcollection, safeSinceMs, maxBatch).catch((err) => {
      const code = String((err as { code?: string })?.code || '').toLowerCase();
      if (code === 'permission-denied') {
        console.warn(`[BackgroundSync] Skipped incremental sync for "${subcollection}" (permission-denied).`);
      }
      return [];
    });

  const [sales, products, expenses, debts, customers] = await Promise.all([
    safeFetch('sales', 50),
    safeFetch('products', 50),
    safeFetch('expenses', 40),
    safeFetch('debts', 40),
    safeFetch('customers', 40),
  ]);

  const allDocs = [...sales, ...products, ...expenses, ...debts, ...customers];
  const nextWatermark = maxTimestampMsFromDocs(allDocs, nowMs);

  return {
    sales,
    products,
    expenses,
    debts,
    customers,
    hasChanges: allDocs.length > 0,
    watermarkMs: nextWatermark,
  };
}

/**
 * Idempotent localStorage retry queue for offline / transient write failures.
 * Guarantees each operationId is enqueued at most once and removed immediately on 2xx success.
 */
export function readRetryQueue(): QueuedRetryOperation[] {
  try {
    const raw = localStorage.getItem(RETRY_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedRetryOperation[]) : [];
  } catch {
    return [];
  }
}

export function enqueueIdempotentRetry(op: Omit<QueuedRetryOperation, 'attempts' | 'createdAtIso'>): void {
  try {
    const current = readRetryQueue();
    if (current.some((item) => item.operationId === op.operationId)) {
      return; // Idempotency guard: never duplicate the same transaction
    }
    const next: QueuedRetryOperation[] = [
      ...current.slice(-49),
      {
        ...op,
        attempts: 0,
        createdAtIso: new Date().toISOString(),
      },
    ];
    localStorage.setItem(RETRY_QUEUE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable
  }
}

export async function flushIdempotentRetryQueue(getAuthToken: () => Promise<string | null>): Promise<number> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  const queue = readRetryQueue();
  if (queue.length === 0) return 0;

  const token = await getAuthToken().catch(() => null);
  if (!token) return 0;

  const remaining: QueuedRetryOperation[] = [];
  let succeeded = 0;

  for (const op of queue) {
    if (op.attempts >= 5) continue; // Drop permanently failed operations after 5 retries
    try {
      const resp = await fetch(op.endpoint, {
        method: op.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Idempotency-Key': op.operationId,
        },
        body: JSON.stringify(op.body),
      });
      if (resp.ok || resp.status === 409) {
        succeeded += 1;
      } else if (resp.status >= 500) {
        remaining.push({ ...op, attempts: op.attempts + 1 });
      }
    } catch {
      remaining.push({ ...op, attempts: op.attempts + 1 });
    }
  }

  try {
    if (remaining.length === 0) {
      localStorage.removeItem(RETRY_QUEUE_STORAGE_KEY);
    } else {
      localStorage.setItem(RETRY_QUEUE_STORAGE_KEY, JSON.stringify(remaining));
    }
  } catch {
    // Ignore storage errors
  }

  return succeeded;
}
