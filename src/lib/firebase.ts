import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Convert technical Firebase / Firestore errors (including JSON payloads thrown by
 * handleFirestoreError) into clear, human-readable messages suitable for UI banners.
 */
export function formatUserError(
  error: unknown,
  fallback = 'Operation could not be completed. Please try again.'
): string {
  if (!error) return fallback;
  let raw = error instanceof Error ? error.message : String(error);
  let op = '';
  let path = '';

  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        raw = parsed.error;
      }
      if (typeof parsed.operationType === 'string') op = parsed.operationType;
      if (typeof parsed.path === 'string') path = parsed.path;
    } catch {
      // Keep raw string
    }
  }

  const lower = raw.toLowerCase();
  if (lower.includes('missing or insufficient permissions') || lower.includes('permission-denied')) {
    const target = path ? ` (${path.split('/').slice(-2).join('/')})` : '';
    const actionLabel = op ? ` to ${op} this record` : '';
    return `Permission denied${actionLabel}${target}. Please verify your account role, email verification, and active shop subscription, then refresh and try again.`;
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'The requested record could not be found. Refresh the page to load the latest data.';
  }
  if (lower.includes('failed-precondition') || lower.includes('requires an index')) {
    return 'Database precondition failed. Please refresh and try again.';
  }
  if (lower.includes('unavailable') || lower.includes('client is offline') || lower.includes('network')) {
    return 'Network connection interrupted. Check your internet connection and try again.';
  }
  if (lower.includes('already-exists')) {
    return 'A matching record already exists.';
  }
  if (lower.includes('unauthenticated') || lower.includes('must be signed in')) {
    return 'Your session has expired. Please sign in again to continue.';
  }

  // Strip noisy FirebaseError prefixes while preserving domain validation messages
  const cleaned = raw.replace(/^FirebaseError:\s*/i, '').replace(/\[code=[^\]]+\]:?\s*/i, '').trim();
  return cleaned || fallback;
}


async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();
