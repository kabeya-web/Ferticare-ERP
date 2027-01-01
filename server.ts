import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { GoogleGenAI } from '@google/genai';

const COMM_GSM7_REGEX =
  /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;

const RECIPIENT_METHOD_LABELS: Record<string, string> = {
  paste_phones: 'Pasted Phone Numbers',
  shop_owners: 'Shop Owners',
  customers: 'Customers',
  specific_shops: 'Specific Shops',
  staff_members: 'Staff Members',
  all_users: 'All Registered Users',
  custom_selection: 'Custom Selection',
};

function normalizeAndValidatePhone(raw: string): {
  raw: string;
  valid: boolean;
  normalized: string;
  format: 'tanzania' | 'international' | 'invalid';
  reason?: string;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { raw, valid: false, normalized: '', format: 'invalid', reason: 'Empty phone number' };
  const cleaned = trimmed.replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(cleaned)) {
    return { raw: trimmed, valid: false, normalized: '', format: 'invalid', reason: 'Contains invalid non-numeric characters' };
  }
  const e164Candidate = cleaned.startsWith('00') ? `+${cleaned.slice(2)}` : cleaned;
  if (/^0[67]\d{8}$/.test(e164Candidate)) {
    return { raw: trimmed, valid: true, normalized: `255${e164Candidate.slice(1)}`, format: 'tanzania' };
  }
  if (/^[67]\d{8}$/.test(e164Candidate)) {
    return { raw: trimmed, valid: true, normalized: `255${e164Candidate}`, format: 'tanzania' };
  }
  const digitsOnly = e164Candidate.startsWith('+') ? e164Candidate.slice(1) : e164Candidate;
  if (/^255[67]\d{8}$/.test(digitsOnly)) {
    return { raw: trimmed, valid: true, normalized: digitsOnly, format: 'tanzania' };
  }
  if (digitsOnly.startsWith('255') || e164Candidate.startsWith('0')) {
    return { raw: trimmed, valid: false, normalized: '', format: 'invalid', reason: 'Invalid Tanzanian mobile format' };
  }
  if (/^[1-9]\d{7,14}$/.test(digitsOnly)) {
    return { raw: trimmed, valid: true, normalized: digitsOnly, format: 'international' };
  }
  return { raw: trimmed, valid: false, normalized: '', format: 'invalid', reason: 'Phone length must be 8–15 digits' };
}

function estimateSmsSegments(message: string, smsRecipientCount: number): {
  charCount: number;
  encoding: 'GSM-7' | 'Unicode';
  segmentsPerMessage: number;
  charsPerSegment: number;
  totalEstimatedUnits: number;
} {
  const text = String(message || '');
  const charCount = text.length;
  if (charCount === 0) {
    return { charCount: 0, encoding: 'GSM-7', segmentsPerMessage: 0, charsPerSegment: 160, totalEstimatedUnits: 0 };
  }
  const isGsm7 = COMM_GSM7_REGEX.test(text);
  const singleLimit = isGsm7 ? 160 : 70;
  const multiLimit = isGsm7 ? 153 : 67;
  const segmentsPerMessage = charCount <= singleLimit ? 1 : Math.ceil(charCount / multiLimit);
  const charsPerSegment = segmentsPerMessage === 1 ? singleLimit : multiLimit;
  const safeRecipients = Math.max(0, Math.floor(smsRecipientCount));
  return {
    charCount,
    encoding: isGsm7 ? 'GSM-7' : 'Unicode',
    segmentsPerMessage,
    charsPerSegment,
    totalEstimatedUnits: segmentsPerMessage * safeRecipients,
  };
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const size = Math.max(1, Math.floor(chunkSize));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const candidatePaths = [
    path.resolve(__dirname, 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '..', 'firebase-applet-config.json'),
  ];
  for (const cfgPath of candidatePaths) {
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
    }
  }
  if (process.env.FIREBASE_PROJECT_ID) {
    return {
      projectId: process.env.FIREBASE_PROJECT_ID,
      firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || '(default)',
      apiKey: process.env.FIREBASE_API_KEY || '',
    };
  }
  throw new Error('Missing firebase-applet-config.json (or FIREBASE_PROJECT_ID environment variable).');
}

const firebaseConfig: FirebaseAppletConfig = loadFirebaseConfig();

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const FIREBASE_API_KEY = (firebaseConfig.apiKey || process.env.FIREBASE_API_KEY || '').trim();
const PORT = Number(process.env.PORT) || 3000;
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

const GEMINI_API_KEY_ENV = 'GEMINI_API_KEY';
let cachedGeminiClient: GoogleGenAI | null = null;
let cachedGeminiKeyFingerprint = '';

export function getGeminiApiKey(): string {
  return (process.env[GEMINI_API_KEY_ENV] || '').trim();
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  const fingerprint = crypto.createHash('sha256').update(apiKey).digest('hex');
  if (!cachedGeminiClient || cachedGeminiKeyFingerprint !== fingerprint) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedGeminiKeyFingerprint = fingerprint;
  }
  return cachedGeminiClient;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
// Verified live NextSMS Tanzania API endpoints (https://messaging-service.co.tz):
// - v2 Bearer Token Balance: GET /api/v2/balance (NOT /api/sms/v2/balance which returns HTTP 404!)
// - v2 Bearer Token Single SMS: POST /api/sms/v2/text/single
// - v1 Basic Auth fallback: GET /api/sms/v1/balance & POST /api/sms/v1/text/single
const NEXTSMS_ORIGIN = 'https://messaging-service.co.tz';
const NEXTSMS_V2_BALANCE_URL = `${NEXTSMS_ORIGIN}/api/v2/balance`;
const NEXTSMS_V2_SINGLE_URL = `${NEXTSMS_ORIGIN}/api/sms/v2/text/single`;
const NEXTSMS_V2_REPORTS_URL = `${NEXTSMS_ORIGIN}/api/sms/v2/reports`;
const NEXTSMS_V1_BALANCE_URL = `${NEXTSMS_ORIGIN}/api/sms/v1/balance`;
const NEXTSMS_V1_SINGLE_URL = `${NEXTSMS_ORIGIN}/api/sms/v1/text/single`;
const NEXTSMS_V1_REPORTS_URL = `${NEXTSMS_ORIGIN}/api/sms/v1/reports`;

function buildNextSmsAuth(rawCredential: string): {
  headerValue: string;
  mode: 'v2_bearer' | 'v1_basic';
  balanceUrl: string;
  singleUrl: string;
  reportsUrl: string;
} {
  const trimmed = rawCredential.trim();
  if (/^Basic\s+/i.test(trimmed)) {
    return {
      headerValue: `Basic ${trimmed.replace(/^Basic\s+/i, '').trim()}`,
      mode: 'v1_basic',
      balanceUrl: NEXTSMS_V1_BALANCE_URL,
      singleUrl: NEXTSMS_V1_SINGLE_URL,
      reportsUrl: NEXTSMS_V1_REPORTS_URL,
    };
  }
  if (/^Bearer\s+/i.test(trimmed)) {
    return {
      headerValue: `Bearer ${trimmed.replace(/^Bearer\s+/i, '').trim()}`,
      mode: 'v2_bearer',
      balanceUrl: NEXTSMS_V2_BALANCE_URL,
      singleUrl: NEXTSMS_V2_SINGLE_URL,
      reportsUrl: NEXTSMS_V2_REPORTS_URL,
    };
  }
  // If user pasted "username:password" (with colon, no spaces), treat as NextSMS v1 Basic Auth
  if (trimmed.includes(':') && !/\s/.test(trimmed)) {
    const encoded = Buffer.from(trimmed, 'utf8').toString('base64');
    return {
      headerValue: `Basic ${encoded}`,
      mode: 'v1_basic',
      balanceUrl: NEXTSMS_V1_BALANCE_URL,
      singleUrl: NEXTSMS_V1_SINGLE_URL,
      reportsUrl: NEXTSMS_V1_REPORTS_URL,
    };
  }
  // Default: NextSMS API v2 Bearer Token
  return {
    headerValue: `Bearer ${trimmed}`,
    mode: 'v2_bearer',
    balanceUrl: NEXTSMS_V2_BALANCE_URL,
    singleUrl: NEXTSMS_V2_SINGLE_URL,
    reportsUrl: NEXTSMS_V2_REPORTS_URL,
  };
}

// Derive 32-byte AES-256-GCM encryption key from server environment
const FALLBACK_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
function hasPersistentEncryptionKey(): boolean {
  return Boolean(
    (process.env.SMS_ENCRYPTION_KEY && process.env.SMS_ENCRYPTION_KEY.trim()) ||
      (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim())
  );
}
function getEncryptionKey(): Buffer {
  const configured =
    (process.env.SMS_ENCRYPTION_KEY && process.env.SMS_ENCRYPTION_KEY.trim()) ||
    (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) ||
    '';
  if (!configured) {
    if (IS_SERVERLESS) {
      throw new Error(
        'SERVER_ENCRYPTION_KEY_MISSING: Set a persistent SMS_ENCRYPTION_KEY in your deployment environment variables (e.g., Vercel → Settings → Environment Variables) so saved NextSMS credentials remain decryptable across requests.'
      );
    }
    return crypto.createHash('sha256').update(FALLBACK_EPHEMERAL_SECRET).digest();
  }
  return crypto.createHash('sha256').update(configured).digest();
}

function encryptSecret(plaintext: string): { ciphertext: string; iv: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: enc.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

function decryptSecret(secretDoc: Record<string, unknown>): string {
  const ciphertext = typeof secretDoc.ciphertext === 'string' ? secretDoc.ciphertext : '';
  const iv = typeof secretDoc.iv === 'string' ? secretDoc.iv : '';
  const tag = typeof secretDoc.tag === 'string' ? secretDoc.tag : '';
  if (!ciphertext || !iv || !tag) {
    throw new Error('Stored SMS API credentials are incomplete.');
  }
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]);
    return dec.toString('utf8');
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('SERVER_ENCRYPTION_KEY_MISSING:')) {
      throw err;
    }
    throw new Error(
      'SMS_TOKEN_DECRYPT_FAILED: Saved NextSMS API token could not be decrypted with the current server key. Ensure a fixed SMS_ENCRYPTION_KEY is set in your server environment variables, then re-save your NextSMS API token in My SMS API Settings.'
    );
  }
}

/**
 * Normalizes Tanzanian and international E.164 phone numbers for NextSMS without corrupting valid international numbers.
 * - TZ local: 0712345678 / 0612345678 / 712345678 -> 255712345678
 * - TZ international: +255712345678 / 255712345678 -> 255712345678
 * - Non-TZ international (with leading + or explicit country code 10-15 digits): preserves digits without forcing 255
 * - Rejects invalid/incomplete numbers (letters, <9 digits, invalid TZ length/prefix)
 */
function normalizeTzPhone(rawPhone: string): string | null {
  if (typeof rawPhone !== 'string') return null;
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;
  // Reject strings containing alphabetical characters
  if (/[a-zA-Z]/.test(trimmed)) return null;

  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (!digits) return null;

  // Explicit Tanzanian formats
  if (digits.startsWith('255')) {
    if (digits.length === 12 && (digits[3] === '6' || digits[3] === '7' || digits[3] === '2')) {
      return digits;
    }
    return null;
  }
  if (digits.startsWith('0')) {
    // 00255... international dialing prefix
    if (digits.startsWith('00255')) {
      const stripped = digits.slice(2);
      if (stripped.length === 12 && (stripped[3] === '6' || stripped[3] === '7' || stripped[3] === '2')) {
        return stripped;
      }
      return null;
    }
    // Standard Tanzanian 10-digit local format: 07XXXXXXXX or 06XXXXXXXX (or 02X landline)
    if (digits.length === 10 && (digits[1] === '6' || digits[1] === '7' || digits[1] === '2')) {
      return `255${digits.slice(1)}`;
    }
    return null;
  }
  if (!hasPlus && digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `255${digits}`;
  }
  // Valid international E.164 numbers (e.g. +254712345678, +447700900123) preserved without corruption
  if (hasPlus && digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  if (!hasPlus && digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0')) {
    return digits;
  }
  return null;
}

// Short-lived idempotency cache to prevent accidental double-clicks or duplicate retries
interface CachedSmsResponse {
  expiresAt: number;
  httpStatus: number;
  body: Record<string, unknown>;
}
const smsIdempotencyCache = new Map<string, CachedSmsResponse>();

function getIdempotentSmsResponse(key: string): CachedSmsResponse | null {
  const now = Date.now();
  const entry = smsIdempotencyCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    smsIdempotencyCache.delete(key);
    return null;
  }
  return entry;
}

function setIdempotentSmsResponse(key: string, httpStatus: number, body: Record<string, unknown>): void {
  const now = Date.now();
  if (smsIdempotencyCache.size > 500) {
    for (const [k, v] of smsIdempotencyCache.entries()) {
      if (v.expiresAt <= now) smsIdempotencyCache.delete(k);
    }
  }
  smsIdempotencyCache.set(key, {
    expiresAt: now + 120_000, // 2 minutes deduplication window
    httpStatus,
    body,
  });
}

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  token: string;
}

type AdminVerificationSource =
  | 'bootstrapped_email'
  | 'admins_collection'
  | 'users_super_admin_role'
  | 'none';

interface AdminAuthDiagnostics {
  uid: string;
  email: string;
  emailVerified: boolean;
  isSystemAdmin: boolean;
  canApproveOwnershipTransfers: boolean;
  matchedBy: AdminVerificationSource;
  hasAdminRecord: boolean;
  userProfileRole: string | null;
  reason: string;
}

interface VerifiedAdminCaller extends VerifiedCaller {
  adminVerificationSource: Exclude<AdminVerificationSource, 'none'>;
  hasAdminRecord: boolean;
  userProfileRole: string | null;
}

class AdminAuthError extends Error {
  readonly errorCode: 'ADMIN_EMAIL_UNVERIFIED' | 'ADMIN_ROLE_REQUIRED';
  readonly diagnosticMessage: string;
  readonly diagnostics: AdminAuthDiagnostics;

  constructor(
    errorCode: 'ADMIN_EMAIL_UNVERIFIED' | 'ADMIN_ROLE_REQUIRED',
    diagnosticMessage: string,
    diagnostics: AdminAuthDiagnostics
  ) {
    // Keep message === 'FORBIDDEN' for backward compatibility with legacy catch blocks,
    // while admin/ownership routes inspect `err instanceof AdminAuthError` for full diagnostics.
    super('FORBIDDEN');
    this.name = 'AdminAuthError';
    this.errorCode = errorCode;
    this.diagnosticMessage = diagnosticMessage;
    this.diagnostics = diagnostics;
  }
}

class FirestoreAccessError extends Error {
  readonly firestoreStatus: number;
  readonly firestorePath: string;
  readonly firestoreDetail: string;

  constructor(firestoreStatus: number, firestorePath: string, firestoreDetail: string) {
    super('FORBIDDEN');
    this.name = 'FirestoreAccessError';
    this.firestoreStatus = firestoreStatus;
    this.firestorePath = firestorePath;
    this.firestoreDetail = firestoreDetail;
  }
}

function sanitizeFirestorePathForLog(rawPath: string): string {
  return String(rawPath || '')
    .split(',')
    .map((part) => {
      const segs = part.trim().split('/').filter(Boolean);
      return segs
        .map((seg, idx) => (idx % 2 === 1 && seg.length > 14 ? `${seg.slice(0, 6)}…` : seg))
        .join('/');
    })
    .join(', ')
    .slice(0, 180);
}

function logFirestoreAccessDenial(
  operation: 'GET' | 'LIST' | 'QUERY' | 'WRITE' | 'BATCH',
  rawPath: string,
  httpStatus: number,
  detail: string
): void {
  const safePath = sanitizeFirestorePathForLog(rawPath);
  const safeDetail = String(detail || `HTTP ${httpStatus}`).replace(/[\r\n]+/g, ' ').slice(0, 220);
  console.warn(
    `[FirestoreAccessDenied] op=${operation} status=${httpStatus} path="${safePath}" detail="${safeDetail}"`
  );
}

async function parseFirestoreHttpErrorDetail(resp: globalThis.Response): Promise<string> {
  const errBody = await resp.text().catch(() => '');
  let detail = errBody.slice(0, 320);
  try {
    const parsed = JSON.parse(errBody) as { error?: { message?: string; status?: string } };
    if (parsed?.error?.message) {
      detail = `${parsed.error.status || resp.status}: ${parsed.error.message}`;
    }
  } catch {
    // keep raw snippet
  }
  return detail || `HTTP ${resp.status}`;
}

async function verifyFirebaseBearer(req: Request): Promise<VerifiedCaller> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHENTICATED');
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 8192) {
    throw new Error('UNAUTHENTICATED');
  }

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    throw new Error('UNAUTHENTICATED');
  }

  const uid = typeof payload.sub === 'string' ? payload.sub : '';
  const email = typeof payload.email === 'string' ? payload.email : '';
  const emailVerified = payload.email_verified === true;

  if (!uid || !VALID_ID_REGEX.test(uid)) {
    throw new Error('UNAUTHENTICATED');
  }

  return { uid, email, emailVerified, token };
}

function parseFirestoreValue(val: Record<string, unknown> | undefined): unknown {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] }).values ?? [];
    return arr.map(parseFirestoreValue);
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = parseFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function toFirestoreValue(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return { nullValue: null };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return value.length === 0 ? { arrayValue: {} } : { arrayValue: { values: value.map(toFirestoreValue) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function parseFirestoreDoc(docObj: { name?: string; fields?: Record<string, Record<string, unknown>> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (docObj.name) {
    const parts = docObj.name.split('/');
    out.id = parts[parts.length - 1];
  }
  if (docObj.fields) {
    for (const [k, v] of Object.entries(docObj.fields)) {
      out[k] = parseFirestoreValue(v);
    }
  }
  return out;
}

async function fetchFirestoreDocAsUser(docPath: string, idToken: string): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${docPath}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (resp.status === 403 || resp.status === 401) {
    const detail = await parseFirestoreHttpErrorDetail(resp);
    logFirestoreAccessDenial('GET', docPath, resp.status, detail);
    throw new FirestoreAccessError(resp.status, docPath, detail);
  }
  if (!resp.ok) {
    throw new Error(`FIRESTORE_ERROR_${resp.status}`);
  }
  const json = (await resp.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> };
  return parseFirestoreDoc(json);
}

async function fetchPublicFirestoreDoc(docPath: string): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${docPath}`;
  const resp = await fetch(url);
  if (resp.status === 404 || resp.status === 403 || resp.status === 401) return null;
  if (!resp.ok) {
    throw new Error(`FIRESTORE_ERROR_${resp.status}`);
  }
  const json = (await resp.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> };
  return parseFirestoreDoc(json);
}

const loginLookupRateMap = new Map<string, { count: number; resetAt: number }>();
function checkLoginLookupRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginLookupRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (loginLookupRateMap.size > 1000) {
      for (const [k, v] of loginLookupRateMap.entries()) {
        if (v.resetAt <= now) loginLookupRateMap.delete(k);
      }
    }
    loginLookupRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) return false;
  entry.count += 1;
  return true;
}

function maskEmailForUi(email: string): string {
  const clean = email.trim();
  const at = clean.indexOf('@');
  if (at <= 1) return clean ? '***' : '';
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  return `${local.slice(0, 2)}***${local.length > 3 ? local.slice(-1) : ''}@${domain}`;
}

async function fetchFirestoreCollectionAsUser(collectionPath: string, idToken: string, pageSize = 100): Promise<Record<string, unknown>[]> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${collectionPath}?pageSize=${pageSize}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return [];
  if (resp.status === 403 || resp.status === 401) {
    const detail = await parseFirestoreHttpErrorDetail(resp);
    logFirestoreAccessDenial('LIST', collectionPath, resp.status, detail);
    throw new FirestoreAccessError(resp.status, collectionPath, detail);
  }
  if (!resp.ok) {
    throw new Error(`FIRESTORE_ERROR_${resp.status}`);
  }
  const json = (await resp.json()) as { documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }> };
  return (json.documents ?? []).map(parseFirestoreDoc);
}

async function runFirestoreStructuredQueryAsUser(
  collectionId: string,
  whereClause: Record<string, unknown>,
  idToken: string,
  limitCount = 100
): Promise<Record<string, unknown>[]> {
  const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents:runQuery`;
  const resp = await fetch(queryUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: whereClause,
        limit: limitCount,
      },
    }),
  });
  if (resp.status === 404) return [];
  if (resp.status === 403 || resp.status === 401) {
    const detail = await parseFirestoreHttpErrorDetail(resp);
    logFirestoreAccessDenial('QUERY', collectionId, resp.status, detail);
    throw new FirestoreAccessError(resp.status, collectionId, detail);
  }
  if (!resp.ok) {
    throw new Error(`FIRESTORE_ERROR_${resp.status}`);
  }
  const rows = (await resp.json()) as Array<{ document?: { name?: string; fields?: Record<string, Record<string, unknown>> } }>;
  const docs: Record<string, unknown>[] = [];
  for (const r of rows) {
    if (r.document) docs.push(parseFirestoreDoc(r.document));
  }
  return docs;
}

async function fetchFirestoreCollectionAllAsUser(
  collectionPath: string,
  idToken: string,
  pageSize = 200,
  maxDocs = 1000
): Promise<Record<string, unknown>[]> {
  const collected: Record<string, unknown>[] = [];
  let pageToken = '';
  let guard = 0;

  while (collected.length < maxDocs && guard < 15) {
    guard += 1;
    const qs = new URLSearchParams({ pageSize: String(Math.min(pageSize, maxDocs - collected.length)) });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${collectionPath}?${qs.toString()}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (resp.status === 404) break;
    if (resp.status === 403 || resp.status === 401) {
      const detail = await parseFirestoreHttpErrorDetail(resp);
      logFirestoreAccessDenial('LIST', collectionPath, resp.status, detail);
      throw new FirestoreAccessError(resp.status, collectionPath, detail);
    }
    if (!resp.ok) {
      throw new Error(`FIRESTORE_ERROR_${resp.status}`);
    }
    const json = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }>;
      nextPageToken?: string;
    };
    const docs = (json.documents ?? []).map(parseFirestoreDoc);
    collected.push(...docs);
    if (!json.nextPageToken || docs.length === 0) break;
    pageToken = json.nextPageToken;
  }

  return collected;
}

// Atomically write a Firestore document with server-side REQUEST_TIME timestamp transforms
async function commitFirestoreDocAsUser(
  docPath: string,
  fieldsObj: Record<string, unknown>,
  serverTimestampFields: string[],
  idToken: string
): Promise<void> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents:commit`;
  const fullDocName = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${docPath}`;

  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(fieldsObj)) {
    fields[k] = toFirestoreValue(v);
  }

  const updateTransforms = serverTimestampFields.map((fieldPath) => ({
    fieldPath,
    setToServerValue: 'REQUEST_TIME',
  }));

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: fullDocName,
            fields,
          },
          updateTransforms,
        },
      ],
    }),
  });

  if (resp.status === 403 || resp.status === 401) {
    const detail = await parseFirestoreHttpErrorDetail(resp);
    logFirestoreAccessDenial('WRITE', docPath, resp.status, detail);
    throw new FirestoreAccessError(resp.status, docPath, detail);
  }
  if (!resp.ok) {
    const errBody = await resp.text();
    throw new Error(`FIRESTORE_WRITE_${resp.status}: ${errBody.slice(0, 220)}`);
  }
}

interface FirestoreBatchWriteSpec {
  docPath: string;
  fields: Record<string, unknown>;
  updateMaskFields?: string[];
  serverTimestampFields?: string[];
  mustNotExist?: boolean;
}

function normalizeShopNameKey(rawName: string): string {
  return rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
}

async function commitFirestoreBatchAsUser(
  specs: FirestoreBatchWriteSpec[],
  idToken: string
): Promise<void> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents:commit`;
  const writes = specs.map((spec) => {
    const fullDocName = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${spec.docPath}`;
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(spec.fields)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    const writeObj: Record<string, unknown> = {
      update: {
        name: fullDocName,
        fields,
      },
    };
    if (spec.updateMaskFields && spec.updateMaskFields.length > 0) {
      writeObj.updateMask = { fieldPaths: spec.updateMaskFields };
    }
    if (spec.serverTimestampFields && spec.serverTimestampFields.length > 0) {
      writeObj.updateTransforms = spec.serverTimestampFields.map((fieldPath) => ({
        fieldPath,
        setToServerValue: 'REQUEST_TIME',
      }));
    }
    if (spec.mustNotExist) {
      writeObj.currentDocument = { exists: false };
    }
    return writeObj;
  });

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    let detail = errBody.slice(0, 360);
    try {
      const parsed = JSON.parse(errBody) as { error?: { message?: string; status?: string } };
      if (parsed?.error?.message) {
        detail = `${parsed.error.status || resp.status}: ${parsed.error.message}`;
      }
    } catch {
      // keep raw snippet
    }
    const batchTargetSummary = Array.from(
      new Set(specs.map((s) => s.docPath.split('/').slice(0, 3).join('/')))
    )
      .slice(0, 6)
      .join(', ');
    if (resp.status === 401) {
      logFirestoreAccessDenial('BATCH', batchTargetSummary || 'batch', 401, detail);
      throw new FirestoreAccessError(401, batchTargetSummary || 'batch', detail);
    }
    if (resp.status === 403) {
      logFirestoreAccessDenial('BATCH', batchTargetSummary || 'batch', 403, detail);
      throw new FirestoreAccessError(403, batchTargetSummary || 'batch', detail);
    }
    throw new Error(`FIRESTORE_BATCH_${resp.status}: ${detail}`);
  }
}

interface NextSmsBalanceResult {
  ok: boolean;
  status: number;
  balanceText: string;
  endpointUsed: string;
  authMode: 'v2_bearer' | 'v1_basic';
  raw?: unknown;
  errorCode?: string;
  error?: string;
}

async function callNextSmsBalance(apiToken: string): Promise<NextSmsBalanceResult> {
  const authCfg = buildNextSmsAuth(apiToken);
  try {
    const resp = await fetch(authCfg.balanceUrl, {
      method: 'GET',
      headers: {
        Authorization: authCfg.headerValue,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await resp.text();
    const trimmed = text.trim();
    const looksLikeHtml =
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<HTML');

    let parsed: unknown = null;
    if (trimmed && !looksLikeHtml) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = trimmed;
      }
    } else {
      parsed = trimmed;
    }

    if (looksLikeHtml) {
      return {
        ok: false,
        status: resp.status || 502,
        balanceText: '',
        endpointUsed: authCfg.balanceUrl,
        authMode: authCfg.mode,
        raw: trimmed.slice(0, 220),
        errorCode: 'PROVIDER_HTML_RESPONSE',
        error: `NextSMS API (${authCfg.balanceUrl}) returned an HTML page instead of JSON (HTTP ${resp.status}). Verify the endpoint URL and API credentials.`,
      };
    }

    if (!resp.ok) {
      const errDetail =
        typeof parsed === 'object' && parsed !== null
          ? JSON.stringify(parsed).slice(0, 220)
          : trimmed.slice(0, 220);
      const authHint =
        resp.status === 401 || resp.status === 403
          ? ' — Verify your NextSMS API v2 Bearer Token (or username:password for v1 Basic Auth) in your NextSMS dashboard.'
          : '';
      return {
        ok: false,
        status: resp.status,
        balanceText: '',
        endpointUsed: authCfg.balanceUrl,
        authMode: authCfg.mode,
        raw: parsed,
        errorCode: resp.status === 401 || resp.status === 403 ? 'PROVIDER_AUTH_FAILED' : `PROVIDER_HTTP_${resp.status}`,
        error: `NextSMS API (${authCfg.balanceUrl}) responded with HTTP ${resp.status}${errDetail ? `: ${errDetail}` : ''}${authHint}`,
      };
    }

    // Extract balance value cleanly from NextSMS v2/v1 JSON shapes
    let balanceVal = '';
    if (typeof parsed === 'object' && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      if (obj.sms_balance !== undefined) balanceVal = `${obj.sms_balance} SMS`;
      else if (obj.balance !== undefined) balanceVal = String(obj.balance);
      else if (typeof obj.data === 'object' && obj.data !== null) {
        const d = obj.data as Record<string, unknown>;
        if (d.sms_balance !== undefined) balanceVal = `${d.sms_balance} SMS`;
        else if (d.balance !== undefined) balanceVal = String(d.balance);
      }
    }
    if (!balanceVal) {
      balanceVal = typeof parsed === 'string' && parsed ? parsed.slice(0, 60) : 'Connected (check account)';
    }

    return {
      ok: true,
      status: resp.status,
      balanceText: balanceVal,
      endpointUsed: authCfg.balanceUrl,
      authMode: authCfg.mode,
      raw: parsed,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      balanceText: '',
      endpointUsed: authCfg.balanceUrl,
      authMode: authCfg.mode,
      errorCode: isTimeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK_ERROR',
      error: isTimeout
        ? `NextSMS API (${authCfg.balanceUrl}) timed out after 15 seconds. Please retry.`
        : `Unable to reach NextSMS API (${authCfg.balanceUrl}): ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

type SmsFailureCategory =
  | 'none'
  | 'invalid_phone'
  | 'sender_id'
  | 'insufficient_balance'
  | 'auth_error'
  | 'rate_limited'
  | 'network_delivery'
  | 'provider_server_error'
  | 'unexpected_html_response'
  | 'api_rejection'
  | 'timeout'
  | 'network_error';

type SmsRecipientDeliveryStatus = 'accepted' | 'delivered' | 'pending' | 'rejected' | 'failed';

interface NextSmsSendResult {
  ok: boolean;
  status: number;
  httpStatus: number;
  deliveryStatus: 'submitted' | 'delivered' | 'rejected' | 'failed';
  providerStatus: SmsRecipientDeliveryStatus;
  messageId: string;
  reference: string;
  endpointUsed: string;
  authMode: 'v2_bearer' | 'v1_basic';
  providerGroupName: string;
  providerStatusName: string;
  providerDescription: string;
  failureCategory: SmsFailureCategory;
  rawResponseSnippet: string;
  errorCode?: string;
  error?: string;
  raw?: unknown;
}

function extractHtmlErrorSummary(rawHtml: string): string {
  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1Match = rawHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const cleanTag = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const titleText = titleMatch ? cleanTag(titleMatch[1]) : '';
  const h1Text = h1Match ? cleanTag(h1Match[1]) : '';
  if (titleText && h1Text && !h1Text.toLowerCase().includes(titleText.toLowerCase())) {
    return `${titleText} — ${h1Text}`.slice(0, 180);
  }
  if (titleText) return titleText.slice(0, 180);
  if (h1Text) return h1Text.slice(0, 180);
  const plainText = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plainText.slice(0, 180);
}

function classifyNextSmsFailureCategory(
  httpStatus: number,
  groupName: string,
  statusName: string,
  detailText: string,
  isHtml: boolean
): SmsFailureCategory {
  const hay = `${groupName} ${statusName} ${detailText}`.toUpperCase();

  if (httpStatus === 429 || hay.includes('TOO MANY REQUESTS') || hay.includes('RATE LIMIT') || hay.includes('THROTTL')) {
    return 'rate_limited';
  }
  if (
    hay.includes('NOT_ENOUGH_CREDIT') ||
    hay.includes('INSUFFICIENT') ||
    hay.includes('LOW_BALANCE') ||
    hay.includes('NO_CREDIT') ||
    hay.includes('OUT OF CREDIT') ||
    (hay.includes('BALANCE') && (hay.includes('LOW') || hay.includes('ZERO') || hay.includes('INSUFFICIENT')))
  ) {
    return 'insufficient_balance';
  }
  if (
    hay.includes('REJECTED_SENDER') ||
    hay.includes('INVALID_SENDER') ||
    hay.includes('UNREGISTERED_SENDER') ||
    hay.includes('SENDER_ID') ||
    hay.includes('SENDER ID') ||
    hay.includes('INVALID FROM') ||
    (hay.includes('SENDER') && (hay.includes('REJECT') || hay.includes('INVALID') || hay.includes('APPROV') || hay.includes('ALLOW')))
  ) {
    return 'sender_id';
  }
  if (
    hay.includes('INVALID_DESTINATION') ||
    hay.includes('REJECTED_DESTINATION') ||
    hay.includes('BAD_NUMBER') ||
    hay.includes('INVALID_NUMBER') ||
    hay.includes('INVALID_PHONE') ||
    hay.includes('INVALID_MSISDN') ||
    hay.includes('INVALID_RECIPIENT') ||
    hay.includes('DESTINATION_NUMBER') ||
    hay.includes('NOT A VALID PHONE') ||
    hay.includes('UNROUTABLE') ||
    hay.includes('BLACKLISTED') ||
    hay.includes('DND')
  ) {
    return 'invalid_phone';
  }
  if (
    httpStatus === 401 ||
    (httpStatus === 403 && !isHtml) ||
    hay.includes('UNAUTHORIZED') ||
    hay.includes('INVALID_TOKEN') ||
    hay.includes('INVALID CREDENTIAL') ||
    hay.includes('AUTHENTICATION')
  ) {
    return 'auth_error';
  }
  if (
    groupName === 'UNDELIVERABLE' ||
    groupName === 'EXPIRED' ||
    hay.includes('UNDELIVERABLE') ||
    hay.includes('EXPIRED') ||
    hay.includes('ABSENT_SUBSCRIBER') ||
    hay.includes('UNREACHABLE') ||
    hay.includes('NETWORK_ERROR') ||
    hay.includes('OPERATOR') ||
    hay.includes('CARRIER')
  ) {
    return 'network_delivery';
  }
  if (httpStatus >= 500) {
    return 'provider_server_error';
  }
  if (isHtml) {
    return httpStatus === 403 ? 'rate_limited' : 'unexpected_html_response';
  }
  return 'api_rejection';
}

function buildHumanFailureReason(
  category: SmsFailureCategory,
  httpStatus: number,
  providerLabel: string,
  detail: string
): string {
  const cleanDetail = detail.replace(/\s+/g, ' ').trim().slice(0, 220);
  const httpTag = httpStatus > 0 ? `HTTP ${httpStatus}` : 'No HTTP response';
  switch (category) {
    case 'invalid_phone':
      return `Invalid or unreachable recipient phone number (${httpTag}${providerLabel ? `, ${providerLabel}` : ''})${cleanDetail ? `: ${cleanDetail}` : ''}.`;
    case 'sender_id':
      return `Sender ID rejected or unapproved by NextSMS (${httpTag}${providerLabel ? `, ${providerLabel}` : ''})${cleanDetail ? `: ${cleanDetail}` : ''}.`;
    case 'insufficient_balance':
      return `Insufficient NextSMS SMS credit balance (${httpTag}${providerLabel ? `, ${providerLabel}` : ''})${cleanDetail ? `: ${cleanDetail}` : ''}.`;
    case 'auth_error':
      return `NextSMS API authentication failed (${httpTag})${cleanDetail ? `: ${cleanDetail}` : '. Verify API token/credentials.'}`;
    case 'rate_limited':
      return `NextSMS gateway rate-limited or blocked burst request (${httpTag})${cleanDetail ? `: ${cleanDetail}` : ''} — safe to retry failed recipients.`;
    case 'network_delivery':
      return `Mobile carrier/network delivery failure (${providerLabel || httpTag})${cleanDetail ? `: ${cleanDetail}` : ''}.`;
    case 'provider_server_error':
      return `NextSMS server error (${httpTag}${cleanDetail ? `: ${cleanDetail}` : ''}) — temporary provider outage or overload; safe to retry.`;
    case 'unexpected_html_response':
      return `NextSMS returned an HTML page instead of JSON (${httpTag}${cleanDetail ? `: "${cleanDetail}"` : ''}) — temporary gateway/proxy response; safe to retry.`;
    case 'timeout':
      return `NextSMS request timed out after 15 seconds (${httpTag}) — safe to retry.`;
    case 'network_error':
      return `Network connection error reaching NextSMS${cleanDetail ? `: ${cleanDetail}` : ''}.`;
    case 'api_rejection':
      return `NextSMS API rejected message (${httpTag}${providerLabel ? `, ${providerLabel}` : ''})${cleanDetail ? `: ${cleanDetail}` : ''}.`;
    default:
      return cleanDetail || `NextSMS response (${httpTag}).`;
  }
}

function classifyNextSmsMessageStatus(
  httpStatus: number,
  groupNameRaw: string,
  statusNameRaw: string,
  descriptionRaw: string
): {
  ok: boolean;
  deliveryStatus: 'submitted' | 'delivered' | 'rejected' | 'failed';
  providerStatus: SmsRecipientDeliveryStatus;
  failureCategory: SmsFailureCategory;
  reason: string;
} {
  const groupName = groupNameRaw.trim().toUpperCase();
  const statusName = statusNameRaw.trim().toUpperCase();
  const description = descriptionRaw.trim();
  const providerLabel = [groupName, statusName].filter(Boolean).join('/');

  if (
    groupName === 'DELIVERED' ||
    statusName === 'DELIVERED_TO_HANDSET' ||
    statusName === 'DELIVERED'
  ) {
    return {
      ok: true,
      deliveryStatus: 'delivered',
      providerStatus: 'delivered',
      failureCategory: 'none',
      reason: description || 'Confirmed delivered to recipient handset.',
    };
  }

  if (
    groupName === 'REJECTED' ||
    statusName.includes('REJECTED') ||
    statusName.includes('INVALID') ||
    statusName.includes('NOT_ENOUGH_CREDITS')
  ) {
    const category = classifyNextSmsFailureCategory(httpStatus, groupName, statusName, description, false);
    return {
      ok: false,
      deliveryStatus: 'rejected',
      providerStatus: 'rejected',
      failureCategory: category,
      reason: buildHumanFailureReason(category, httpStatus, providerLabel, description || statusName || 'Rejected by gateway'),
    };
  }

  if (
    groupName === 'UNDELIVERABLE' ||
    groupName === 'EXPIRED' ||
    groupName === 'FAILED' ||
    statusName.includes('UNDELIVERABLE') ||
    statusName.includes('EXPIRED') ||
    statusName.includes('FAILED')
  ) {
    const category = classifyNextSmsFailureCategory(httpStatus, groupName, statusName, description, false);
    return {
      ok: false,
      deliveryStatus: 'failed',
      providerStatus: 'failed',
      failureCategory: category,
      reason: buildHumanFailureReason(category, httpStatus, providerLabel, description || statusName || 'Undeliverable on carrier network'),
    };
  }

  if (
    statusName === 'PENDING_WAITING_DELIVERY' ||
    statusName === 'PENDING_SENDING' ||
    groupName === 'QUEUED'
  ) {
    return {
      ok: true,
      deliveryStatus: 'submitted',
      providerStatus: 'pending',
      failureCategory: 'none',
      reason: description || 'Queued at NextSMS gateway; awaiting carrier confirmation.',
    };
  }

  // PENDING_ACCEPTED / PENDING_ENROUTE / ACCEPTED / SENT -> accepted by provider, NOT yet confirmed delivered!
  return {
    ok: true,
    deliveryStatus: 'submitted',
    providerStatus: 'accepted',
    failureCategory: 'none',
    reason: description || 'Accepted by NextSMS for delivery (awaiting handset delivery report).',
  };
}

function parseNextSmsSendResponse(
  httpStatus: number,
  contentType: string,
  rawText: string,
  endpointUsed: string,
  authMode: 'v2_bearer' | 'v1_basic',
  reference: string
): NextSmsSendResult {
  const trimmed = rawText.trim();
  const isHtmlContentType = contentType.toLowerCase().includes('text/html');
  const looksLikeHtml =
    isHtmlContentType ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML') ||
    /^<(head|body|title|h1|center)\b/i.test(trimmed);

  let parsed: unknown = null;
  let isJson = false;
  if (trimmed && !looksLikeHtml) {
    try {
      parsed = JSON.parse(trimmed);
      isJson = true;
    } catch {
      parsed = trimmed;
    }
  } else {
    parsed = trimmed;
  }

  if (looksLikeHtml) {
    const htmlSummary = extractHtmlErrorSummary(trimmed);
    const category = classifyNextSmsFailureCategory(httpStatus, 'HTML_RESPONSE', `HTTP_${httpStatus || 502}_HTML`, htmlSummary, true);
    const reason = buildHumanFailureReason(category, httpStatus || 502, `HTTP_${httpStatus || 502}_HTML`, htmlSummary);
    return {
      ok: false,
      status: httpStatus || 502,
      httpStatus: httpStatus || 502,
      deliveryStatus: 'failed',
      providerStatus: 'failed',
      messageId: '',
      reference,
      endpointUsed,
      authMode,
      providerGroupName: 'HTML_RESPONSE',
      providerStatusName: `HTTP_${httpStatus || 502}_HTML`,
      providerDescription: htmlSummary || `Unexpected HTML response (HTTP ${httpStatus || 502})`,
      failureCategory: category,
      rawResponseSnippet: (htmlSummary || trimmed).slice(0, 320),
      raw: trimmed.slice(0, 320),
      errorCode: category === 'rate_limited' ? 'PROVIDER_RATE_LIMITED' : category === 'provider_server_error' ? `PROVIDER_HTTP_${httpStatus || 502}` : 'PROVIDER_HTML_RESPONSE',
      error: reason,
    };
  }

  if (httpStatus < 200 || httpStatus >= 300) {
    let detail = trimmed.slice(0, 240);
    let groupName = `HTTP_${httpStatus}`;
    let statusName = `HTTP_${httpStatus}`;
    if (isJson && typeof parsed === 'object' && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      const reqErr = (obj.requestError as Record<string, unknown> | undefined)?.serviceException as Record<string, unknown> | undefined;
      if (reqErr) {
        statusName = String(reqErr.messageId || statusName);
        detail = String(reqErr.text || JSON.stringify(reqErr)).slice(0, 240);
      } else if (typeof obj.message === 'string' && obj.message.trim()) {
        detail = obj.message.trim().slice(0, 240);
      } else if (typeof obj.error === 'string' && obj.error.trim()) {
        detail = obj.error.trim().slice(0, 240);
      } else {
        detail = JSON.stringify(obj).slice(0, 240);
      }
    }
    const category = classifyNextSmsFailureCategory(httpStatus, groupName, statusName, detail, false);
    const isApiRejected = httpStatus === 400 || httpStatus === 422 || category === 'invalid_phone' || category === 'sender_id' || category === 'insufficient_balance';
    const reason = buildHumanFailureReason(category, httpStatus, statusName, detail);
    return {
      ok: false,
      status: httpStatus,
      httpStatus,
      deliveryStatus: isApiRejected ? 'rejected' : 'failed',
      providerStatus: isApiRejected ? 'rejected' : 'failed',
      messageId: '',
      reference,
      endpointUsed,
      authMode,
      providerGroupName: groupName,
      providerStatusName: statusName,
      providerDescription: detail || `HTTP ${httpStatus}`,
      failureCategory: category,
      rawResponseSnippet: trimmed.slice(0, 320),
      raw: parsed,
      errorCode: category === 'auth_error' ? 'PROVIDER_AUTH_FAILED' : `PROVIDER_HTTP_${httpStatus}`,
      error: reason,
    };
  }

  let messageId = '';
  if (isJson && typeof parsed === 'object' && parsed !== null) {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.messageId === 'string' || typeof obj.messageId === 'number') {
      messageId = String(obj.messageId);
    } else if (typeof obj.data === 'object' && obj.data !== null) {
      const d = obj.data as Record<string, unknown>;
      if (typeof d.messageId === 'string' || typeof d.messageId === 'number') {
        messageId = String(d.messageId);
      }
    }

    if (Array.isArray(obj.messages) && obj.messages.length > 0) {
      const first = obj.messages[0] as Record<string, unknown>;
      if (typeof first.messageId === 'string' || typeof first.messageId === 'number') {
        messageId = String(first.messageId);
      }
      const st = first.status as Record<string, unknown> | undefined;
      const groupName = typeof st?.groupName === 'string' ? st.groupName.toUpperCase() : '';
      const statusName = typeof st?.name === 'string' ? st.name.toUpperCase() : '';
      const description = typeof st?.description === 'string' ? st.description : '';
      const classified = classifyNextSmsMessageStatus(httpStatus, groupName, statusName, description);
      return {
        ok: classified.ok,
        status: classified.ok ? httpStatus : 422,
        httpStatus,
        deliveryStatus: classified.deliveryStatus,
        providerStatus: classified.providerStatus,
        messageId,
        reference,
        endpointUsed,
        authMode,
        providerGroupName: groupName || (classified.ok ? 'ACCEPTED' : 'REJECTED'),
        providerStatusName: statusName || (classified.ok ? 'PENDING_ACCEPTED' : 'REJECTED'),
        providerDescription: classified.reason,
        failureCategory: classified.failureCategory,
        rawResponseSnippet: trimmed.slice(0, 320),
        raw: parsed,
        errorCode: classified.ok ? undefined : `NEXTSMS_${statusName || groupName || 'REJECTED'}`,
        error: classified.ok ? undefined : classified.reason,
      };
    }

    if (obj.success === false || obj.error) {
      const detail = String(obj.error || obj.message || JSON.stringify(obj)).slice(0, 240);
      const category = classifyNextSmsFailureCategory(httpStatus, 'REJECTED', 'ERROR_BODY', detail, false);
      const reason = buildHumanFailureReason(category, httpStatus, 'REJECTED', detail);
      return {
        ok: false,
        status: 422,
        httpStatus,
        deliveryStatus: 'rejected',
        providerStatus: 'rejected',
        messageId,
        reference,
        endpointUsed,
        authMode,
        providerGroupName: 'REJECTED',
        providerStatusName: 'NEXTSMS_ERROR_BODY',
        providerDescription: detail,
        failureCategory: category,
        rawResponseSnippet: trimmed.slice(0, 320),
        raw: parsed,
        errorCode: 'NEXTSMS_ERROR_BODY',
        error: reason,
      };
    }
  }

  // Non-JSON 2xx body with no structured confirmation -> treat cautiously as failed rather than fake delivered
  if (!isJson && trimmed) {
    const detail = trimmed.slice(0, 200);
    return {
      ok: false,
      status: httpStatus,
      httpStatus,
      deliveryStatus: 'failed',
      providerStatus: 'failed',
      messageId: '',
      reference,
      endpointUsed,
      authMode,
      providerGroupName: 'UNEXPECTED_BODY',
      providerStatusName: 'NON_JSON_RESPONSE',
      providerDescription: detail,
      failureCategory: 'unexpected_html_response',
      rawResponseSnippet: trimmed.slice(0, 320),
      raw: trimmed.slice(0, 320),
      errorCode: 'PROVIDER_NON_JSON',
      error: `NextSMS returned an unexpected non-JSON response (HTTP ${httpStatus}): ${detail}`,
    };
  }

  // Generic HTTP 200 JSON accepted response without explicit DELIVERED_TO_HANDSET -> accepted (NOT delivered)
  return {
    ok: true,
    status: httpStatus,
    httpStatus,
    deliveryStatus: 'submitted',
    providerStatus: 'accepted',
    messageId,
    reference,
    endpointUsed,
    authMode,
    providerGroupName: 'ACCEPTED',
    providerStatusName: 'PROVIDER_ACCEPTED',
    providerDescription: 'Accepted by NextSMS gateway (awaiting handset delivery report).',
    failureCategory: 'none',
    rawResponseSnippet: trimmed.slice(0, 320),
    raw: parsed,
  };
}

async function callNextSmsSendSingle(
  apiToken: string,
  from: string,
  to: string,
  text: string,
  customReference?: string
): Promise<NextSmsSendResult> {
  const authCfg = buildNextSmsAuth(apiToken);
  const reference = (customReference || `fc_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`).slice(0, 64);
  try {
    const resp = await fetch(authCfg.singleUrl, {
      method: 'POST',
      headers: {
        Authorization: authCfg.headerValue,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        from,
        to,
        text,
        reference,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const rawText = await resp.text();
    const contentType = resp.headers.get('content-type') || '';
    return parseNextSmsSendResponse(resp.status, contentType, rawText, authCfg.singleUrl, authCfg.mode, reference);
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const category: SmsFailureCategory = isTimeout ? 'timeout' : 'network_error';
    const rawMsg = err instanceof Error ? err.message : 'Unknown network error';
    const reason = buildHumanFailureReason(category, isTimeout ? 504 : 0, isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR', rawMsg);
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      httpStatus: isTimeout ? 504 : 0,
      deliveryStatus: 'failed',
      providerStatus: 'failed',
      messageId: '',
      reference,
      endpointUsed: authCfg.singleUrl,
      authMode: authCfg.mode,
      providerGroupName: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      providerStatusName: isTimeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK_ERROR',
      providerDescription: reason,
      failureCategory: category,
      rawResponseSnippet: rawMsg.slice(0, 320),
      errorCode: isTimeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK_ERROR',
      error: reason,
    };
  }
}

interface NextSmsDeliveryReportLookup {
  found: boolean;
  httpStatus: number;
  providerStatus: SmsRecipientDeliveryStatus;
  providerGroupName: string;
  providerStatusName: string;
  providerDescription: string;
  failureCategory: SmsFailureCategory;
  deliveredAtIso?: string;
  rawResponseSnippet: string;
}

async function callNextSmsFetchDeliveryReport(
  apiToken: string,
  messageId: string,
  reference?: string
): Promise<NextSmsDeliveryReportLookup> {
  const authCfg = buildNextSmsAuth(apiToken);
  const qs = new URLSearchParams();
  if (messageId) qs.set('messageId', messageId);
  else if (reference) qs.set('reference', reference);
  const url = `${authCfg.reportsUrl}?${qs.toString()}`;
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: authCfg.headerValue,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12_000),
    });
    const rawText = await resp.text();
    const trimmed = rawText.trim();
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const looksLikeHtml =
      contentType.includes('text/html') ||
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<HTML');

    if (looksLikeHtml || !resp.ok) {
      const summary = looksLikeHtml ? extractHtmlErrorSummary(trimmed) : trimmed.slice(0, 200);
      return {
        found: false,
        httpStatus: resp.status,
        providerStatus: 'accepted',
        providerGroupName: 'DLR_UNAVAILABLE',
        providerStatusName: `HTTP_${resp.status}`,
        providerDescription: summary || `Delivery report endpoint returned HTTP ${resp.status}`,
        failureCategory: 'none',
        rawResponseSnippet: (summary || trimmed).slice(0, 320),
      };
    }

    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return {
        found: false,
        httpStatus: resp.status,
        providerStatus: 'accepted',
        providerGroupName: 'DLR_UNPARSEABLE',
        providerStatusName: 'NON_JSON',
        providerDescription: 'Delivery report response was not JSON.',
        failureCategory: 'none',
        rawResponseSnippet: trimmed.slice(0, 320),
      };
    }

    const list = Array.isArray(parsed.results)
      ? parsed.results
      : Array.isArray(parsed.messages)
        ? parsed.messages
        : Array.isArray(parsed.data)
          ? parsed.data
          : [];
    if (list.length === 0) {
      return {
        found: false,
        httpStatus: resp.status,
        providerStatus: 'accepted',
        providerGroupName: 'PENDING',
        providerStatusName: 'DLR_NOT_YET_AVAILABLE',
        providerDescription: 'No carrier delivery report received yet; SMS remains accepted/in transit.',
        failureCategory: 'none',
        rawResponseSnippet: trimmed.slice(0, 320),
      };
    }

    const entry = list[0] as Record<string, unknown>;
    const st = (entry.status || {}) as Record<string, unknown>;
    const groupName = typeof st.groupName === 'string' ? st.groupName.toUpperCase() : '';
    const statusName = typeof st.name === 'string' ? st.name.toUpperCase() : '';
    const description = typeof st.description === 'string' ? st.description : '';
    const doneAt = typeof entry.doneAt === 'string' ? entry.doneAt : typeof entry.sentAt === 'string' ? entry.sentAt : '';
    const classified = classifyNextSmsMessageStatus(resp.status, groupName, statusName, description);
    return {
      found: true,
      httpStatus: resp.status,
      providerStatus: classified.providerStatus,
      providerGroupName: groupName || 'PENDING',
      providerStatusName: statusName || 'PENDING',
      providerDescription: classified.reason,
      failureCategory: classified.failureCategory,
      deliveredAtIso: classified.providerStatus === 'delivered' ? doneAt || new Date().toISOString() : undefined,
      rawResponseSnippet: trimmed.slice(0, 320),
    };
  } catch (err) {
    return {
      found: false,
      httpStatus: 0,
      providerStatus: 'accepted',
      providerGroupName: 'DLR_FETCH_ERROR',
      providerStatusName: 'DLR_FETCH_ERROR',
      providerDescription: err instanceof Error ? err.message : 'Unable to query NextSMS delivery report.',
      failureCategory: 'none',
      rawResponseSnippet: (err instanceof Error ? err.message : '').slice(0, 320),
    };
  }
}

async function resolveShopSmsCredentials(
  tenantId: string,
  idToken: string
): Promise<{ token: string; senderId: string; mode: 'shop' | 'platform'; config: Record<string, unknown> }> {
  const config = await fetchFirestoreDocAsUser(`tenants/${tenantId}/smsConfig/default`, idToken);
  if (!config) {
    throw new Error('SMS_NOT_CONFIGURED: Please configure your NextSMS API settings first.');
  }

  if (config.usePlatformService === true) {
    const platSettings = await fetchFirestoreDocAsUser('platformSettings/default', idToken);
    if (!platSettings || platSettings.platformSmsEnabled !== true) {
      throw new Error('SMS_PLATFORM_DISABLED: Platform SMS service has not been enabled by the Platform Administrator.');
    }
    // Platform secret is only accessible if admin or via server env fallback
    let platToken = process.env.PLATFORM_NEXTSMS_API_TOKEN || '';
    if (!platToken) {
      try {
        const platSecret = await fetchFirestoreDocAsUser('platformSecrets/nextsms', idToken);
        if (platSecret) platToken = decryptSecret(platSecret);
      } catch {
        // Non-admin cannot directly read platformSecrets via client token
      }
    }
    if (!platToken) {
      throw new Error('SMS_PLATFORM_UNCONFIGURED: Platform SMS credentials are not configured on the server. Configure your own NextSMS API token in My SMS API Settings.');
    }
    const senderId = String(config.senderId || platSettings.platformSmsSenderId || '').trim();
    if (!senderId) {
      throw new Error('SMS_NO_SENDER_ID: Approved Sender ID is required.');
    }
    return { token: platToken, senderId, mode: 'platform', config };
  }

  const secretDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}/smsSecrets/nextsms`, idToken);
  if (!secretDoc) {
    throw new Error('SMS_NOT_CONFIGURED: No NextSMS API token has been saved for this shop yet.');
  }
  const token = decryptSecret(secretDoc);
  const senderId = String(config.senderId || '').trim();
  if (!senderId) {
    throw new Error('SMS_NO_SENDER_ID: Approved NextSMS Sender ID is required.');
  }
  return { token, senderId, mode: 'shop', config };
}

async function isCallerDatabaseAdmin(caller: VerifiedCaller): Promise<boolean> {
  if (!caller.emailVerified || !VALID_ID_REGEX.test(caller.uid)) return false;
  const [adminDoc, userDoc] = await Promise.all([
    fetchFirestoreDocAsUser(`admins/${caller.uid}`, caller.token).catch(() => null),
    fetchFirestoreDocAsUser(`users/${caller.uid}`, caller.token).catch(() => null),
  ]);
  if (adminDoc) return true;
  return String(userDoc?.role || '').trim() === 'super_admin';
}

async function isTenantSubscriptionActive(
  tenant: Record<string, unknown> | null,
  caller: VerifiedCaller
): Promise<boolean> {
  if (tenant) {
    const status = String(tenant.subscriptionStatus || '');
    if (status === 'active' || status === 'trial') {
      const expiresRaw = tenant.subscriptionExpiresAt;
      if (typeof expiresRaw !== 'string' || !expiresRaw) return true;
      const ms = Date.parse(expiresRaw);
      if (!Number.isFinite(ms) || ms > Date.now()) return true;
    }
  }
  return isCallerDatabaseAdmin(caller);
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  // Handle malformed JSON request bodies with structured JSON (NEVER Express default HTML error page!)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        success: false,
        status: 'failed',
        errorCode: 'INVALID_JSON_BODY',
        error: 'Malformed JSON in request payload. Please ensure valid JSON is sent.',
      });
      return;
    }
    next(err);
  });

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      success: true,
      status: 'ok',
      platform: 'FertiCare ERP',
      runtime: IS_SERVERLESS ? 'serverless' : 'node-express',
      encryptionKeyConfigured: hasPersistentEncryptionKey(),
    });
  });

  // =========================================================
  // 1. NEXTSMS API V2 — SHOP OWNER ROUTES
  // =========================================================

  app.post('/api/sms/config', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return;
      }

      const { tenantId, senderId, apiToken, costPerPart, sendingEnabled, usePlatformService } = req.body as {
        tenantId?: unknown;
        senderId?: unknown;
        apiToken?: unknown;
        costPerPart?: unknown;
        sendingEnabled?: unknown;
        usePlatformService?: unknown;
      };

      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }
      const cleanSender = typeof senderId === 'string' ? senderId.trim().slice(0, 40) : '';
      const cleanCost = Math.max(0, Number(costPerPart) || 0);
      const enableSend = Boolean(sendingEnabled);
      const usePlatform = Boolean(usePlatformService);

      // Verify platform SMS is actually enabled before allowing usePlatformService
      if (usePlatform) {
        const platSettings = await fetchFirestoreDocAsUser('platformSettings/default', caller.token);
        if (!platSettings || platSettings.platformSmsEnabled !== true) {
          res.status(400).json({ error: 'Platform SMS service is currently disabled by the Platform Administrator.' });
          return;
        }
      }

      const existingConfig = await fetchFirestoreDocAsUser(`tenants/${tenantId}/smsConfig/default`, caller.token);
      let hasToken = Boolean(existingConfig?.hasToken);

      if (typeof apiToken === 'string' && apiToken.trim().length > 0) {
        const cleanToken = apiToken.trim();
        if (cleanToken.length > 512) {
          res.status(400).json({ error: 'API token exceeds maximum allowed length.' });
          return;
        }
        const encrypted = encryptSecret(cleanToken);
        await commitFirestoreDocAsUser(
          `tenants/${tenantId}/smsSecrets/nextsms`,
          {
            provider: 'nextsms_v2',
            ciphertext: encrypted.ciphertext,
            iv: encrypted.iv,
            tag: encrypted.tag,
            updatedBy: caller.uid,
          },
          ['updatedAt'],
          caller.token
        );
        hasToken = true;
      }

      await commitFirestoreDocAsUser(
        `tenants/${tenantId}/smsConfig/default`,
        {
          tenantId,
          provider: 'nextsms_v2',
          senderId: cleanSender,
          costPerPart: cleanCost,
          sendingEnabled: enableSend,
          usePlatformService: usePlatform,
          hasToken,
          accountStatus: hasToken || usePlatform ? (String(existingConfig?.accountStatus || 'Configured — test connection')) : 'Not configured',
          lastBalance: String(existingConfig?.lastBalance || ''),
          lastCheckedAt: String(existingConfig?.lastCheckedAt || ''),
        },
        ['updatedAt'],
        caller.token
      );

      res.json({
        saved: true,
        hasToken,
        senderId: cleanSender,
        sendingEnabled: enableSend,
        usePlatformService: usePlatform,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Only the shop owner or platform administrator can configure SMS API settings.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/sms/test', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return;
      }
      const { tenantId } = req.body as { tenantId?: unknown };
      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      const result = await callNextSmsBalance(creds.token);
      const checkedAt = new Date().toISOString();

      await commitFirestoreDocAsUser(
        `tenants/${tenantId}/smsConfig/default`,
        {
          tenantId,
          provider: 'nextsms_v2',
          senderId: String(creds.config.senderId || ''),
          costPerPart: Number(creds.config.costPerPart || 0),
          sendingEnabled: Boolean(creds.config.sendingEnabled),
          usePlatformService: Boolean(creds.config.usePlatformService),
          hasToken: Boolean(creds.config.hasToken),
          accountStatus: result.ok ? 'Connected' : `Error (${result.status})`,
          lastBalance: result.ok ? result.balanceText : String(creds.config.lastBalance || ''),
          lastCheckedAt: checkedAt,
        },
        ['updatedAt'],
        caller.token
      );

      if (!result.ok) {
        res.status(502).json({
          success: false,
          connected: false,
          status: 'failed',
          errorCode: result.errorCode || 'PROVIDER_CONNECTION_FAILED',
          error: result.error || 'NextSMS connection failed.',
          endpointUsed: result.endpointUsed,
          authMode: result.authMode,
          providerResponse: result.raw ?? null,
          checkedAt,
        });
        return;
      }

      res.json({
        success: true,
        connected: true,
        status: 'connected',
        message: `Connected to NextSMS (${result.balanceText})`,
        balance: result.balanceText,
        endpointUsed: result.endpointUsed,
        authMode: result.authMode,
        providerResponse: result.raw ?? null,
        checkedAt,
        mode: creds.mode,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, connected: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({
          success: false,
          connected: false,
          errorCode: 'FORBIDDEN',
          error: 'Only the shop owner or platform administrator can test SMS credentials.',
        });
        return;
      }
      res.status(400).json({ success: false, connected: false, errorCode: 'SMS_CONFIG_ERROR', error: msg });
    }
  });

  app.post('/api/sms/send-test', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, sent: false, errorCode: 'EMAIL_NOT_VERIFIED', error: 'Verified account required.' });
        return;
      }
      const { tenantId, toPhone, to, message, requestId } = req.body as {
        tenantId?: unknown;
        toPhone?: unknown;
        to?: unknown;
        message?: unknown;
        requestId?: unknown;
      };
      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, sent: false, errorCode: 'INVALID_TENANT', error: 'Invalid tenant identifier.' });
        return;
      }
      const rawRecipient = typeof toPhone === 'string' ? toPhone : typeof to === 'string' ? to : '';
      if (!rawRecipient.trim()) {
        res.status(400).json({ success: false, sent: false, errorCode: 'MISSING_PHONE', error: 'Phone number is required.' });
        return;
      }
      const normalized = normalizeTzPhone(rawRecipient);
      if (!normalized) {
        res.status(400).json({
          success: false,
          sent: false,
          errorCode: 'INVALID_PHONE',
          error: 'Invalid phone number. Use Tanzanian format e.g. 0712345678, +255712345678, or 255712345678.',
        });
        return;
      }

      const idemKey =
        typeof requestId === 'string' && requestId.trim()
          ? `test:${caller.uid}:${tenantId}:${requestId.trim()}`
          : '';
      if (idemKey) {
        const cached = getIdempotentSmsResponse(idemKey);
        if (cached) {
          res.status(cached.httpStatus).json({ ...cached.body, duplicatePrevented: true });
          return;
        }
      }

      const text =
        typeof message === 'string' && message.trim()
          ? message.trim().slice(0, 500)
          : 'Test SMS from FertiCare ERP via NextSMS.';

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!(await isTenantSubscriptionActive(tenant, caller))) {
        res.status(402).json({
          success: false,
          sent: false,
          status: 'rejected',
          errorCode: 'SUBSCRIPTION_EXPIRED',
          error: 'Shop subscription is expired or suspended. Please renew your subscription to send SMS.',
        });
        return;
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      if (!creds.config.sendingEnabled) {
        res.status(400).json({
          success: false,
          sent: false,
          status: 'rejected',
          errorCode: 'SMS_DISABLED',
          error: 'SMS sending is currently toggled off in My SMS API Settings.',
        });
        return;
      }

      const sendRes = await callNextSmsSendSingle(creds.token, creds.senderId, normalized, text, idemKey || undefined);
      if (!sendRes.ok) {
        const failBody = {
          success: false,
          sent: false,
          status: sendRes.deliveryStatus,
          to: normalized,
          senderId: creds.senderId,
          messageId: sendRes.messageId || null,
          endpointUsed: sendRes.endpointUsed,
          authMode: sendRes.authMode,
          providerResponse: sendRes.raw ?? null,
          errorCode: sendRes.errorCode || 'PROVIDER_REJECTED',
          error: sendRes.error || 'NextSMS rejected the test SMS.',
        };
        if (idemKey) setIdempotentSmsResponse(idemKey, 502, failBody);
        res.status(502).json(failBody);
        return;
      }

      const okBody = {
        success: true,
        sent: true,
        status: sendRes.deliveryStatus,
        message:
          sendRes.deliveryStatus === 'delivered'
            ? `Test SMS delivered to ${normalized}`
            : `Test SMS submitted to NextSMS for ${normalized} (awaiting handset delivery)`,
        to: normalized,
        senderId: creds.senderId,
        messageId: sendRes.messageId || null,
        endpointUsed: sendRes.endpointUsed,
        authMode: sendRes.authMode,
        providerResponse: sendRes.raw ?? null,
      };
      if (idemKey) setIdempotentSmsResponse(idemKey, 200, okBody);
      res.json(okBody);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, sent: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({
          success: false,
          sent: false,
          errorCode: 'FORBIDDEN',
          error: 'Only the shop owner or platform administrator can send a test SMS.',
        });
        return;
      }
      res.status(400).json({ success: false, sent: false, errorCode: 'SMS_SEND_ERROR', error: msg });
    }
  });

  // Single-recipient Tenant SMS Dispatch (used by Clinic Appointments, Follow-Ups, and Quick SMS)
  // Exposes BOTH /api/sms/send-single and legacy /api/sms/send-tenant alias so no caller ever hits HTML 404!
  const handleSendSingleTenantSms = async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, sent: false, errorCode: 'EMAIL_NOT_VERIFIED', error: 'Verified account required.' });
        return;
      }
      const {
        tenantId,
        to,
        toPhone,
        message,
        recipientName,
        customerId,
        category,
        requestId,
      } = req.body as {
        tenantId?: unknown;
        to?: unknown;
        toPhone?: unknown;
        message?: unknown;
        recipientName?: unknown;
        customerId?: unknown;
        category?: unknown;
        requestId?: unknown;
      };

      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, sent: false, errorCode: 'INVALID_TENANT', error: 'Invalid tenant identifier.' });
        return;
      }
      const rawRecipient = typeof toPhone === 'string' ? toPhone : typeof to === 'string' ? to : '';
      const normalized = normalizeTzPhone(rawRecipient);
      if (!normalized) {
        res.status(400).json({
          success: false,
          sent: false,
          errorCode: 'INVALID_PHONE',
          error: 'Invalid phone number. Use Tanzanian format e.g. 0712345678, +255712345678, or 255712345678.',
        });
        return;
      }
      const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 1200) : '';
      if (!cleanMessage) {
        res.status(400).json({ success: false, sent: false, errorCode: 'EMPTY_MESSAGE', error: 'SMS message body is required.' });
        return;
      }

      const idemKey =
        typeof requestId === 'string' && requestId.trim()
          ? `single:${caller.uid}:${tenantId}:${requestId.trim()}`
          : '';
      if (idemKey) {
        const cached = getIdempotentSmsResponse(idemKey);
        if (cached) {
          res.status(cached.httpStatus).json({ ...cached.body, duplicatePrevented: true });
          return;
        }
      }

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!(await isTenantSubscriptionActive(tenant, caller))) {
        res.status(402).json({
          success: false,
          sent: false,
          status: 'rejected',
          errorCode: 'SUBSCRIPTION_EXPIRED',
          error: 'Shop subscription is expired or suspended. Renew your plan to send SMS.',
        });
        return;
      }

      // Pharmacy-only granular SMS permission enforcement (non-Pharmacy tenants keep existing behavior untouched)
      if (tenant && tenant.businessType === 'pharmacy' && tenant.ownerId !== caller.uid && !(await isCallerDatabaseAdmin(caller))) {
        const empDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}/employees/${caller.uid}`, caller.token).catch(() => null);
        const gp = empDoc && typeof empDoc.pharmacyPermissions === 'object' && empDoc.pharmacyPermissions !== null
          ? (empDoc.pharmacyPermissions as Record<string, unknown>)
          : null;
        const canSendSingle = Boolean(
          empDoc?.isActive === true &&
          (gp ? gp.sendIndividualSms === true : empDoc?.canManageSms === true)
        );
        if (!canSendSingle) {
          res.status(403).json({
            success: false,
            sent: false,
            status: 'rejected',
            errorCode: 'PHARMACY_SMS_FORBIDDEN',
            error: 'Your Pharmacy role does not include permission to send individual SMS messages.',
          });
          return;
        }
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      if (!creds.config.sendingEnabled) {
        res.status(400).json({
          success: false,
          sent: false,
          status: 'rejected',
          errorCode: 'SMS_DISABLED',
          error: 'SMS sending is disabled in My SMS API Settings. Enable sending first.',
        });
        return;
      }

      const sendRes = await callNextSmsSendSingle(creds.token, creds.senderId, normalized, cleanMessage, idemKey || undefined);

      // Record every SMS attempt (submitted, delivered, failed, or rejected) in tenant communications log
      const commId = `comm_sms_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      const allowedCategories = new Set([
        'patient_follow_up', 'dosage_day_10', 'dosage_day_20', 'dosage_day_30',
        'registered_non_purchaser', 'thank_you', 'payment_received', 'debt_reminder',
        'outstanding_balance', 'proforma_invoice', 'invoice', 'sales_receipt',
        'order_confirmation', 'order_status_update', 'subscription_expiry',
        'subscription_confirmed', 'general', 'promotional', 'follow_up', 'check_in', 'broadcast',
      ]);
      const safeCat = typeof category === 'string' && allowedCategories.has(category) ? category : 'general';
      const safeCustomerId = typeof customerId === 'string' && VALID_ID_REGEX.test(customerId) ? customerId : '';
      const safeRecipientName =
        typeof recipientName === 'string' && recipientName.trim() ? recipientName.trim().slice(0, 120) : normalized;

      await commitFirestoreDocAsUser(
        `tenants/${tenantId}/communications/${commId}`,
        {
          tenantId,
          customerId: safeCustomerId,
          customerName: safeRecipientName,
          customerPhone: normalized,
          channel: 'sms',
          category: safeCat,
          message: cleanMessage,
          status: sendRes.ok ? sendRes.deliveryStatus : sendRes.deliveryStatus,
          senderId: creds.senderId.slice(0, 40),
          providerMessageId: (sendRes.messageId || '').slice(0, 160),
          providerResponse: (
            typeof sendRes.raw === 'string' ? sendRes.raw : JSON.stringify(sendRes.raw ?? '')
          ).slice(0, 580),
          sentByUid: caller.uid,
          approvedByName: caller.email.slice(0, 120),
          deliveryError: sendRes.ok ? '' : String(sendRes.error || 'SMS failed').slice(0, 290),
        },
        ['createdAt'],
        caller.token
      ).catch(() => {});

      if (!sendRes.ok) {
        const failBody = {
          success: false,
          sent: false,
          status: sendRes.deliveryStatus,
          to: normalized,
          senderId: creds.senderId,
          messageId: sendRes.messageId || null,
          endpointUsed: sendRes.endpointUsed,
          authMode: sendRes.authMode,
          providerResponse: sendRes.raw ?? null,
          errorCode: sendRes.errorCode || 'PROVIDER_REJECTED',
          error: sendRes.error || 'NextSMS rejected the SMS.',
        };
        if (idemKey) setIdempotentSmsResponse(idemKey, 502, failBody);
        res.status(502).json(failBody);
        return;
      }

      const okBody = {
        success: true,
        sent: true,
        status: sendRes.deliveryStatus,
        message:
          sendRes.deliveryStatus === 'delivered'
            ? `SMS delivered to ${normalized}`
            : `SMS submitted to NextSMS for ${normalized}`,
        to: normalized,
        senderId: creds.senderId,
        messageId: sendRes.messageId || null,
        endpointUsed: sendRes.endpointUsed,
        authMode: sendRes.authMode,
        providerResponse: sendRes.raw ?? null,
      };
      if (idemKey) setIdempotentSmsResponse(idemKey, 200, okBody);
      res.json(okBody);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, sent: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({
          success: false,
          sent: false,
          errorCode: 'FORBIDDEN',
          error: 'Not authorized to dispatch SMS for this shop.',
        });
        return;
      }
      res.status(400).json({ success: false, sent: false, errorCode: 'SMS_SEND_ERROR', error: msg });
    }
  };

  app.post('/api/sms/send-single', handleSendSingleTenantSms);
  app.post('/api/sms/send-tenant', handleSendSingleTenantSms);

  app.post('/api/sms/send-campaign', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_NOT_VERIFIED', error: 'Verified account required.' });
        return;
      }

      const { tenantId, recipients, requestId } = req.body as {
        tenantId?: unknown;
        recipients?: unknown;
        requestId?: unknown;
      };
      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_TENANT', error: 'Invalid tenant identifier.' });
        return;
      }
      if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > 100) {
        res.status(400).json({
          success: false,
          errorCode: 'INVALID_RECIPIENTS',
          error: 'Provide between 1 and 100 recipients per campaign dispatch.',
        });
        return;
      }

      const idemKey =
        typeof requestId === 'string' && requestId.trim()
          ? `campaign:${caller.uid}:${tenantId}:${requestId.trim()}`
          : '';
      if (idemKey) {
        const cached = getIdempotentSmsResponse(idemKey);
        if (cached) {
          res.status(cached.httpStatus).json({ ...cached.body, duplicatePrevented: true });
          return;
        }
      }

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!(await isTenantSubscriptionActive(tenant, caller))) {
        res.status(402).json({
          success: false,
          errorCode: 'SUBSCRIPTION_EXPIRED',
          error: 'Shop subscription is expired or suspended. Renew your plan to dispatch SMS campaigns.',
        });
        return;
      }

      // Pharmacy-only granular bulk SMS permission enforcement
      if (tenant && tenant.businessType === 'pharmacy' && tenant.ownerId !== caller.uid && !(await isCallerDatabaseAdmin(caller))) {
        const empDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}/employees/${caller.uid}`, caller.token).catch(() => null);
        const gp = empDoc && typeof empDoc.pharmacyPermissions === 'object' && empDoc.pharmacyPermissions !== null
          ? (empDoc.pharmacyPermissions as Record<string, unknown>)
          : null;
        const canSendBulk = Boolean(
          empDoc?.isActive === true &&
          (gp ? gp.sendBulkSms === true : empDoc?.canManageSms === true)
        );
        if (!canSendBulk) {
          res.status(403).json({
            success: false,
            errorCode: 'PHARMACY_BULK_SMS_FORBIDDEN',
            error: 'Your Pharmacy role does not include permission to send bulk SMS campaigns.',
          });
          return;
        }
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      if (!creds.config.sendingEnabled) {
        res.status(400).json({
          success: false,
          errorCode: 'SMS_DISABLED',
          error: 'SMS sending is disabled in My SMS API Settings. Enable sending first.',
        });
        return;
      }

      let submittedCount = 0;
      let failedCount = 0;
      const errors: string[] = [];
      const messageIds: string[] = [];
      let lastEndpoint = '';

      for (let i = 0; i < recipients.length; i += 1) {
        const rec = recipients[i] as { phone?: unknown; text?: unknown };
        const norm = typeof rec.phone === 'string' ? normalizeTzPhone(rec.phone) : null;
        const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 1200) : '';
        if (!norm || !text) {
          failedCount += 1;
          if (errors.length < 5) {
            errors.push(`Invalid phone or empty text (${String(rec.phone || '')})`);
          }
          continue;
        }
        const ref = idemKey ? `${idemKey}_${i}` : undefined;
        const resSingle = await callNextSmsSendSingle(creds.token, creds.senderId, norm, text, ref);
        lastEndpoint = resSingle.endpointUsed;
        if (resSingle.ok) {
          submittedCount += 1;
          if (resSingle.messageId) messageIds.push(resSingle.messageId);
        } else {
          failedCount += 1;
          if (errors.length < 5) {
            errors.push(`${norm}: ${resSingle.error || 'Failed'}`);
          }
        }
      }

      const status =
        submittedCount > 0 && failedCount === 0
          ? 'submitted'
          : submittedCount > 0 && failedCount > 0
            ? 'partial'
            : 'failed';

      const responseBody = {
        success: submittedCount > 0,
        status,
        submittedCount,
        deliveredCount: submittedCount,
        failedCount,
        messageIds: messageIds.slice(0, 50),
        endpointUsed: lastEndpoint,
        senderId: creds.senderId,
        errorSummary: errors.join('; ').slice(0, 380),
        error: submittedCount === 0 ? errors.join('; ').slice(0, 380) || 'All messages failed.' : null,
      };
      if (idemKey) setIdempotentSmsResponse(idemKey, 200, responseBody);
      res.json(responseBody);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'Not authorized to dispatch SMS for this shop. Shop owner credentials are required.',
        });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'SMS_CAMPAIGN_ERROR', error: msg });
    }
  });

  // =========================================================
  // 2. NEXTSMS API V2 — SUPER ADMIN PLATFORM SMS ROUTES
  // =========================================================

  app.post('/api/admin/sms/config', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return;
      }
      const { platformSmsEnabled, platformSmsSenderId, apiToken } = req.body as {
        platformSmsEnabled?: unknown;
        platformSmsSenderId?: unknown;
        apiToken?: unknown;
      };

      const existing = (await fetchFirestoreDocAsUser('platformSettings/default', caller.token)) || {};
      let hasToken = Boolean(existing.platformSmsHasToken);

      if (typeof apiToken === 'string' && apiToken.trim().length > 0) {
        const encrypted = encryptSecret(apiToken.trim().slice(0, 512));
        await commitFirestoreDocAsUser(
          'platformSecrets/nextsms',
          {
            provider: 'nextsms_v2',
            ciphertext: encrypted.ciphertext,
            iv: encrypted.iv,
            tag: encrypted.tag,
            updatedBy: caller.uid,
          },
          ['updatedAt'],
          caller.token
        );
        hasToken = true;
      }

      await commitFirestoreDocAsUser(
        'platformSettings/default',
        {
          platformName: String(existing.platformName || 'FertiCare ERP'),
          platformLogoUrl: String(existing.platformLogoUrl || ''),
          platformDescription: String(existing.platformDescription || 'Multi-Tenant Healthcare & Retail ERP Platform'),
          primaryColor: String(existing.primaryColor || '#0F2557'),
          supportPhone: String(existing.supportPhone || '+255 759 360 235'),
          supportEmail: String(existing.supportEmail || 'mzakiruramadhan95@gmail.com'),
          website: String(existing.website || ''),
          mobileMoneyNumber: String(existing.mobileMoneyNumber || '+255 759 360 235'),
          mobileMoneyAccountName: String(existing.mobileMoneyAccountName || 'MZAKIRU RAMADHAN'),
          bankAccountNumber: String(existing.bankAccountNumber || '0152659867500'),
          bankName: String(existing.bankName || 'CRDB Bank'),
          bankAccountName: String(existing.bankAccountName || 'MZAKIRU RAMADHAN'),
          defaultReceiptBranding: String(existing.defaultReceiptBranding || 'Powered by FertiCare ERP'),
          platformSmsEnabled: Boolean(platformSmsEnabled),
          platformSmsSenderId: typeof platformSmsSenderId === 'string' ? platformSmsSenderId.trim().slice(0, 40) : String(existing.platformSmsSenderId || ''),
          platformSmsHasToken: hasToken,
          platformSmsBalance: String(existing.platformSmsBalance || ''),
          platformSmsLastCheckedAt: String(existing.platformSmsLastCheckedAt || ''),
        },
        ['updatedAt'],
        caller.token
      );

      res.json({ saved: true, platformSmsHasToken: hasToken });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Platform Administrator access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/sms/test', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return;
      }
      const secretDoc = await fetchFirestoreDocAsUser('platformSecrets/nextsms', caller.token);
      if (!secretDoc) {
        res.status(400).json({ connected: false, error: 'No platform NextSMS API token configured yet.' });
        return;
      }
      const token = decryptSecret(secretDoc);
      const result = await callNextSmsBalance(token);
      const checkedAt = new Date().toISOString();

      const existing = (await fetchFirestoreDocAsUser('platformSettings/default', caller.token)) || {};
      await commitFirestoreDocAsUser(
        'platformSettings/default',
        {
          platformName: String(existing.platformName || 'FertiCare ERP'),
          platformLogoUrl: String(existing.platformLogoUrl || ''),
          platformDescription: String(existing.platformDescription || 'Multi-Tenant Healthcare & Retail ERP Platform'),
          primaryColor: String(existing.primaryColor || '#0F2557'),
          supportPhone: String(existing.supportPhone || '+255 759 360 235'),
          supportEmail: String(existing.supportEmail || 'mzakiruramadhan95@gmail.com'),
          website: String(existing.website || ''),
          mobileMoneyNumber: String(existing.mobileMoneyNumber || '+255 759 360 235'),
          mobileMoneyAccountName: String(existing.mobileMoneyAccountName || 'MZAKIRU RAMADHAN'),
          bankAccountNumber: String(existing.bankAccountNumber || '0152659867500'),
          bankName: String(existing.bankName || 'CRDB Bank'),
          bankAccountName: String(existing.bankAccountName || 'MZAKIRU RAMADHAN'),
          defaultReceiptBranding: String(existing.defaultReceiptBranding || 'Powered by FertiCare ERP'),
          platformSmsEnabled: Boolean(existing.platformSmsEnabled),
          platformSmsSenderId: String(existing.platformSmsSenderId || ''),
          platformSmsHasToken: true,
          platformSmsBalance: result.ok ? result.balanceText : String(existing.platformSmsBalance || ''),
          platformSmsLastCheckedAt: checkedAt,
        },
        ['updatedAt'],
        caller.token
      );

      if (!result.ok) {
        res.status(502).json({
          success: false,
          connected: false,
          status: 'failed',
          errorCode: result.errorCode || 'PROVIDER_CONNECTION_FAILED',
          error: result.error,
          endpointUsed: result.endpointUsed,
          authMode: result.authMode,
          providerResponse: result.raw ?? null,
          checkedAt,
        });
        return;
      }
      res.json({
        success: true,
        connected: true,
        status: 'connected',
        message: `NextSMS connected (${result.balanceText})`,
        balance: result.balanceText,
        endpointUsed: result.endpointUsed,
        authMode: result.authMode,
        providerResponse: result.raw ?? null,
        checkedAt,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, connected: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ success: false, connected: false, errorCode: 'FORBIDDEN', error: 'Platform Administrator access required.' });
        return;
      }
      res.status(500).json({ success: false, connected: false, errorCode: 'ADMIN_SMS_TEST_ERROR', error: msg });
    }
  });

  app.post('/api/admin/sms/send-test', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, sent: false, errorCode: 'EMAIL_NOT_VERIFIED', error: 'Verified account required.' });
        return;
      }
      // Accept BOTH `toPhone` and `to` so all callers work seamlessly
      const { toPhone, to, message, senderId, requestId } = req.body as {
        toPhone?: unknown;
        to?: unknown;
        message?: unknown;
        senderId?: unknown;
        requestId?: unknown;
      };
      const rawRecipient = typeof toPhone === 'string' ? toPhone : typeof to === 'string' ? to : '';
      if (!rawRecipient.trim()) {
        res.status(400).json({ success: false, sent: false, errorCode: 'MISSING_PHONE', error: 'Recipient phone number is required.' });
        return;
      }
      const normalized = normalizeTzPhone(rawRecipient);
      if (!normalized) {
        res.status(400).json({
          success: false,
          sent: false,
          errorCode: 'INVALID_PHONE',
          error: 'Invalid phone number (use Tanzanian format e.g. 0712345678, +255712345678, or 255712345678).',
        });
        return;
      }

      const idemKey =
        typeof requestId === 'string' && requestId.trim()
          ? `admtest:${caller.uid}:${requestId.trim()}`
          : '';
      if (idemKey) {
        const cached = getIdempotentSmsResponse(idemKey);
        if (cached) {
          res.status(cached.httpStatus).json({ ...cached.body, duplicatePrevented: true });
          return;
        }
      }

      const secretDoc = await fetchFirestoreDocAsUser('platformSecrets/nextsms', caller.token);
      if (!secretDoc) {
        res.status(400).json({
          success: false,
          sent: false,
          errorCode: 'NO_PLATFORM_TOKEN',
          error: 'No platform NextSMS API token configured yet.',
        });
        return;
      }
      const existing = (await fetchFirestoreDocAsUser('platformSettings/default', caller.token)) || {};
      const resolvedSender =
        (typeof senderId === 'string' && senderId.trim()) ||
        String(existing.platformSmsSenderId || '').trim();
      if (!resolvedSender) {
        res.status(400).json({
          success: false,
          sent: false,
          errorCode: 'NO_SENDER_ID',
          error: 'Default Platform Sender ID must be configured first.',
        });
        return;
      }
      const token = decryptSecret(secretDoc);
      const text =
        typeof message === 'string' && message.trim()
          ? message.trim().slice(0, 500)
          : 'Test SMS from FertiCare ERP Platform Gateway via NextSMS.';
      const sendRes = await callNextSmsSendSingle(token, resolvedSender, normalized, text, idemKey || undefined);
      if (!sendRes.ok) {
        const failBody = {
          success: false,
          sent: false,
          status: sendRes.deliveryStatus,
          to: normalized,
          senderId: resolvedSender,
          messageId: sendRes.messageId || null,
          endpointUsed: sendRes.endpointUsed,
          authMode: sendRes.authMode,
          providerResponse: sendRes.raw ?? null,
          errorCode: sendRes.errorCode || 'PROVIDER_REJECTED',
          error: sendRes.error || 'NextSMS rejected the platform test SMS.',
        };
        if (idemKey) setIdempotentSmsResponse(idemKey, 502, failBody);
        res.status(502).json(failBody);
        return;
      }
      const okBody = {
        success: true,
        sent: true,
        status: sendRes.deliveryStatus,
        message:
          sendRes.deliveryStatus === 'delivered'
            ? `Platform test SMS delivered to ${normalized}`
            : `Platform test SMS submitted to NextSMS for ${normalized}`,
        to: normalized,
        senderId: resolvedSender,
        messageId: sendRes.messageId || null,
        endpointUsed: sendRes.endpointUsed,
        authMode: sendRes.authMode,
        providerResponse: sendRes.raw ?? null,
      };
      if (idemKey) setIdempotentSmsResponse(idemKey, 200, okBody);
      res.json(okBody);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, sent: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ success: false, sent: false, errorCode: 'FORBIDDEN', error: 'Platform Administrator access required.' });
        return;
      }
      res.status(500).json({ success: false, sent: false, errorCode: 'ADMIN_SMS_SEND_ERROR', error: msg });
    }
  });

  app.get('/api/sms/diagnostics', async (req: Request, res: Response) => {
    try {
      await verifyFirebaseBearer(req);
      res.json({
        provider: 'NextSMS Tanzania',
        runtime: IS_SERVERLESS ? 'serverless' : 'node-express',
        encryptionKeyConfigured: hasPersistentEncryptionKey(),
        endpoints: {
          v2Balance: NEXTSMS_V2_BALANCE_URL,
          v2SendSingle: NEXTSMS_V2_SINGLE_URL,
          v1BalanceFallback: NEXTSMS_V1_BALANCE_URL,
          v1SendSingleFallback: NEXTSMS_V1_SINGLE_URL,
        },
        authModesSupported: ['Bearer <v2_api_token>', 'Basic <base64_user_pass>', 'username:password (auto-encoded v1)'],
      });
    } catch {
      res.status(401).json({ error: 'Authentication required.' });
    }
  });

  // =========================================================
  // 3. GEMINI AI BUSINESS ASSISTANT (STRICT ADMIN COST ISOLATION)
  // =========================================================

  app.post('/api/ai/assistant', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required for AI Business Assistant.' });
        return;
      }

      const { tenantId, scope: rawScope, ownedShopIds: rawOwnedShopIds, question, history } = req.body as {
        tenantId?: unknown;
        scope?: unknown;
        ownedShopIds?: unknown;
        question?: unknown;
        history?: unknown;
      };

      const requestedScope: 'single_shop' | 'all_shops' | 'platform_admin' =
        rawScope === 'all_shops'
          ? 'all_shops'
          : rawScope === 'platform_admin'
            ? 'platform_admin'
            : 'single_shop';

      if (requestedScope !== 'platform_admin' && (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId))) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }
      if (typeof question !== 'string' || question.trim().length < 2 || question.length > 1500) {
        res.status(400).json({ error: 'Please enter a business question between 2 and 1,500 characters.' });
        return;
      }
      if (!getGeminiApiKey()) {
        res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
        return;
      }

      const safeHistory: Array<{ role: 'user' | 'model'; text: string }> = [];
      if (Array.isArray(history)) {
        for (const h of history.slice(-10)) {
          if (
            h &&
            typeof h === 'object' &&
            ((h as { role?: unknown }).role === 'user' || (h as { role?: unknown }).role === 'model') &&
            typeof (h as { text?: unknown }).text === 'string'
          ) {
            safeHistory.push({
              role: (h as { role: 'user' | 'model' }).role,
              text: String((h as { text: string }).text).slice(0, 1500),
            });
          }
        }
      }

      const now = new Date();
      const todayIso = now.toISOString().slice(0, 10);
      const thisMonthPrefix = todayIso.slice(0, 7);
      const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const lastMonthPrefix = prevMonthDate.toISOString().slice(0, 7);
      const ninetyDaysLater = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);

      const adminEval = await evaluateSuperAdminCaller(caller);

      const extractShopAiKnowledge = (settingsDoc: Record<string, unknown> | null) => {
        const raw =
          settingsDoc && typeof settingsDoc.aiKnowledge === 'object' && settingsDoc.aiKnowledge !== null
            ? (settingsDoc.aiKnowledge as Record<string, unknown>)
            : null;
        if (!raw) return { knowledge: null as Record<string, string> | null, hasCustomKnowledge: false };
        const fields = [
          'businessDescription',
          'productsAndCategories',
          'operatingProcedures',
          'customerServiceGuidelines',
          'pricingPolicies',
          'salesProcedures',
          'stockManagementProcedures',
          'staffResponsibilities',
          'faqs',
          'customInstructions',
          'preferredLanguage',
          'additionalInfo',
        ];
        const out: Record<string, string> = {};
        let nonEmptyCount = 0;
        for (const f of fields) {
          const v = typeof raw[f] === 'string' ? raw[f].trim().slice(0, 2500) : '';
          if (v) {
            out[f] = v;
            if (f !== 'preferredLanguage') nonEmptyCount += 1;
          }
        }
        return { knowledge: nonEmptyCount > 0 || out.preferredLanguage ? out : null, hasCustomKnowledge: nonEmptyCount > 0 };
      };

      const computeShopAnalytics = async (
        tid: string,
        tenantDoc: Record<string, unknown>,
        perms: {
          canSeeFinancialCosts: boolean;
          canSeeSales: boolean;
          canSeeInventory: boolean;
          canSeeExpenses: boolean;
          canSeeDebts: boolean;
          canSeeCustomers: boolean;
          canSeeFollowUps: boolean;
          canSeeSavings: boolean;
        }
      ) => {
        const [
          settingsDoc,
          products,
          sales,
          expenses,
          debts,
          customers,
          followUps,
          savingsActivities,
          productCosts,
          saleFinancials,
        ] = await Promise.all([
          fetchFirestoreDocAsUser(`tenants/${tid}/settings/default`, caller.token).catch(() => null),
          perms.canSeeInventory
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/products`, caller.token, 200).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeSales
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/sales`, caller.token, 250).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeExpenses
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/expenses`, caller.token, 200).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeDebts
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/debts`, caller.token, 200).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeCustomers
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/customers`, caller.token, 200).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeFollowUps
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/followUps`, caller.token, 100).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeSavings
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/savingsActivities`, caller.token, 50).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeFinancialCosts
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/productCosts`, caller.token, 200).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
          perms.canSeeFinancialCosts
            ? fetchFirestoreCollectionAsUser(`tenants/${tid}/saleFinancials`, caller.token, 250).catch(() => [])
            : Promise.resolve([] as Record<string, unknown>[]),
        ]);

        const costByProductId: Record<string, number> = {};
        for (const pc of productCosts) {
          costByProductId[String(pc.productId || pc.id)] = Number(pc.buyingPrice || 0);
        }
        const finBySaleId: Record<string, { totalCost: number; profit: number }> = {};
        for (const sf of saleFinancials) {
          finBySaleId[String(sf.saleId || sf.id)] = {
            totalCost: Number(sf.totalCost || 0),
            profit: Number(sf.profit || 0),
          };
        }

        const currency = String(tenantDoc.currency || 'TZS');
        const activeSales = sales.filter((s) => s.status !== 'cancelled');
        const activeExpenses = expenses.filter((e) => e.status !== 'voided');

        const getSaleDateStr = (s: Record<string, unknown>) =>
          String(s.saleDate || s.createdAt || '').slice(0, 10);
        const getExpDateStr = (e: Record<string, unknown>) =>
          String(e.expenseDate || e.date || e.createdAt || '').slice(0, 10);

        const todaySales = activeSales.filter((s) => getSaleDateStr(s) === todayIso);
        const thisMonthSales = activeSales.filter((s) => getSaleDateStr(s).startsWith(thisMonthPrefix));
        const lastMonthSales = activeSales.filter((s) => getSaleDateStr(s).startsWith(lastMonthPrefix));

        const totalRevenue = activeSales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0);
        const todayRevenue = todaySales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0);
        const thisMonthRevenue = thisMonthSales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0);
        const lastMonthRevenue = lastMonthSales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0);

        const totalExpenses = activeExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
        const thisMonthExpenses = activeExpenses
          .filter((e) => getExpDateStr(e).startsWith(thisMonthPrefix))
          .reduce((acc, e) => acc + Number(e.amount || 0), 0);
        const lastMonthExpenses = activeExpenses
          .filter((e) => getExpDateStr(e).startsWith(lastMonthPrefix))
          .reduce((acc, e) => acc + Number(e.amount || 0), 0);

        const openDebts = debts.filter((d) => d.status !== 'settled' && Number(d.balance || 0) > 0);
        const outstandingDebts = openDebts.reduce((acc, d) => acc + Number(d.balance || 0), 0);

        const computeCostOfSales = (list: Record<string, unknown>[]) =>
          list.reduce((acc, s) => {
            const fin = finBySaleId[String(s.id)];
            return acc + (fin ? fin.totalCost : Number(s.costOfGoods || 0));
          }, 0);

        let totalCogs = 0;
        let grossProfit = 0;
        let thisMonthGrossProfit = 0;
        let thisMonthNetProfit = 0;
        let lastMonthGrossProfit = 0;
        let lastMonthNetProfit = 0;
        let inventoryValuation = 0;

        if (perms.canSeeFinancialCosts) {
          totalCogs = computeCostOfSales(activeSales);
          grossProfit = totalRevenue - totalCogs;
          const thisMonthCogs = computeCostOfSales(thisMonthSales);
          const lastMonthCogs = computeCostOfSales(lastMonthSales);
          thisMonthGrossProfit = thisMonthRevenue - thisMonthCogs;
          thisMonthNetProfit = thisMonthGrossProfit - thisMonthExpenses;
          lastMonthGrossProfit = lastMonthRevenue - lastMonthCogs;
          lastMonthNetProfit = lastMonthGrossProfit - lastMonthExpenses;
          inventoryValuation = products.reduce((acc, p) => {
            const buy = costByProductId[String(p.id)] ?? Number(p.purchasePrice || 0);
            return acc + buy * Number(p.stockQuantity || 0);
          }, 0);
        }

        const productStats: Record<string, { productId: string; name: string; qtySold: number; revenue: number }> = {};
        for (const s of activeSales) {
          const items = Array.isArray(s.items) ? s.items : [];
          for (const rawItem of items) {
            const item = rawItem as Record<string, unknown>;
            const pid = String(item.productId || item.name || 'unknown');
            if (!productStats[pid]) {
              productStats[pid] = { productId: pid, name: String(item.name || 'Item'), qtySold: 0, revenue: 0 };
            }
            productStats[pid].qtySold += Number(item.qty || 0);
            productStats[pid].revenue += Number(item.total || 0);
          }
        }
        const fastestSellingProducts = Object.values(productStats)
          .sort((a, b) => b.qtySold - a.qtySold || b.revenue - a.revenue)
          .slice(0, 10);

        const lowStockProducts = products
          .filter((p) => Number(p.stockQuantity || 0) <= Number(p.lowStockThreshold || 5))
          .map((p) => ({
            name: p.name,
            stock: Number(p.stockQuantity || 0),
            threshold: Number(p.lowStockThreshold || 5),
            unit: p.unit || 'pcs',
            recentUnitsSold: productStats[String(p.id)]?.qtySold || 0,
          }))
          .sort((a, b) => b.recentUnitsSold - a.recentUnitsSold || a.stock - b.stock);

        const outOfStockProducts = lowStockProducts.filter((p) => p.stock <= 0);
        const expiringSoon = products
          .filter((p) => typeof p.expiryDate === 'string' && p.expiryDate.length >= 8 && p.expiryDate <= ninetyDaysLater)
          .map((p) => ({
            name: p.name,
            expiryDate: p.expiryDate,
            stock: Number(p.stockQuantity || 0),
            expired: String(p.expiryDate) < todayIso,
          }));

        const expThisMonthByCat: Record<string, number> = {};
        const expLastMonthByCat: Record<string, number> = {};
        const expAllByCat: Record<string, number> = {};
        if (perms.canSeeExpenses) {
          for (const e of activeExpenses) {
            const cat = String(e.category || 'Other');
            const amt = Number(e.amount || 0);
            expAllByCat[cat] = (expAllByCat[cat] || 0) + amt;
            const dStr = getExpDateStr(e);
            if (dStr.startsWith(thisMonthPrefix)) expThisMonthByCat[cat] = (expThisMonthByCat[cat] || 0) + amt;
            else if (dStr.startsWith(lastMonthPrefix)) expLastMonthByCat[cat] = (expLastMonthByCat[cat] || 0) + amt;
          }
        }
        const expenseCategoryComparison = perms.canSeeExpenses
          ? Object.keys({ ...expThisMonthByCat, ...expLastMonthByCat })
              .map((cat) => {
                const thisM = expThisMonthByCat[cat] || 0;
                const lastM = expLastMonthByCat[cat] || 0;
                return { category: cat, thisMonth: thisM, lastMonth: lastM, change: thisM - lastM };
              })
              .sort((a, b) => b.change - a.change)
              .slice(0, 10)
          : [];

        const topCustomerDebts = perms.canSeeDebts
          ? [...openDebts]
              .sort((a, b) => Number(b.balance || 0) - Number(a.balance || 0))
              .slice(0, 15)
              .map((d) => ({
                customer: d.customerName || 'Customer',
                phone: d.customerPhone || '',
                balance: Number(d.balance || 0),
                dueDate: d.dueDate || '',
                overdue: Boolean(typeof d.dueDate === 'string' && d.dueDate.length >= 8 && d.dueDate < todayIso),
              }))
          : [];

        const pendingFollowUps = followUps.filter((f) => f.status !== 'completed');
        const overdueFollowUps = pendingFollowUps.filter(
          (f) => typeof f.dueDate === 'string' && f.dueDate.length >= 8 && f.dueDate <= todayIso
        );

        const metrics: Record<string, unknown> = {};
        if (perms.canSeeSales) {
          metrics.todaySalesCount = todaySales.length;
          metrics.todayRevenue = todayRevenue;
          metrics.thisMonthSalesCount = thisMonthSales.length;
          metrics.thisMonthRevenue = thisMonthRevenue;
          metrics.lastMonthSalesCount = lastMonthSales.length;
          metrics.lastMonthRevenue = lastMonthRevenue;
          metrics.monthOverMonthRevenueChangePct =
            lastMonthRevenue > 0
              ? Number((((thisMonthRevenue - lastMonthRevenue) / lastMonthRevenue) * 100).toFixed(1))
              : null;
          metrics.totalSalesCount = activeSales.length;
          metrics.totalRevenue = totalRevenue;
        }
        if (perms.canSeeExpenses) {
          metrics.thisMonthExpenses = thisMonthExpenses;
          metrics.lastMonthExpenses = lastMonthExpenses;
          metrics.totalExpenses = totalExpenses;
        }
        if (perms.canSeeDebts) {
          metrics.outstandingDebts = outstandingDebts;
          metrics.openDebtCount = openDebts.length;
        }
        if (perms.canSeeCustomers) {
          metrics.totalCustomers = customers.length;
        }
        if (perms.canSeeInventory) {
          metrics.totalProducts = products.length;
          metrics.lowStockCount = lowStockProducts.length;
          metrics.outOfStockCount = outOfStockProducts.length;
        }
        if (perms.canSeeFollowUps) {
          metrics.pendingFollowUpsCount = pendingFollowUps.length;
          metrics.overdueFollowUpsCount = overdueFollowUps.length;
        }
        if (perms.canSeeFinancialCosts) {
          metrics.totalCostOfGoodsSold = totalCogs;
          metrics.grossProfit = grossProfit;
          metrics.netOperatingProfit = grossProfit - totalExpenses;
          metrics.thisMonthGrossProfit = thisMonthGrossProfit;
          metrics.thisMonthNetProfit = thisMonthNetProfit;
          metrics.lastMonthGrossProfit = lastMonthGrossProfit;
          metrics.lastMonthNetProfit = lastMonthNetProfit;
          metrics.inventoryValuationAtCost = inventoryValuation;
        }

        const { knowledge, hasCustomKnowledge } = extractShopAiKnowledge(settingsDoc);

        return {
          currency,
          metrics,
          hasCustomKnowledge,
          shopAiKnowledge: knowledge,
          snapshot: {
            shopId: tid,
            shopName: tenantDoc.name,
            location: [tenantDoc.district, tenantDoc.region].filter(Boolean).join(', ') || tenantDoc.address || '',
            businessType: tenantDoc.businessType,
            currency,
            asOfDate: todayIso,
            thisMonth: thisMonthPrefix,
            lastMonth: lastMonthPrefix,
            metrics,
            fastestSellingProducts: perms.canSeeSales ? fastestSellingProducts : [],
            lowStockAndRestockPriority: perms.canSeeInventory ? lowStockProducts.slice(0, 15) : [],
            expiringSoonProducts: perms.canSeeInventory ? expiringSoon.slice(0, 12) : [],
            expenseByCategoryAllTime: perms.canSeeExpenses ? expAllByCat : {},
            expenseCategoryMonthOverMonth: expenseCategoryComparison,
            topCustomerDebts,
            savingsSummary: perms.canSeeSavings
              ? {
                  accountsCount: savingsActivities.length,
                  totalBalance: savingsActivities.reduce((acc, a) => acc + Number(a.outstandingBalance || 0), 0),
                }
              : undefined,
            followUpsDueSample: perms.canSeeFollowUps
              ? overdueFollowUps.slice(0, 10).map((f) => ({
                  customer: f.customerName,
                  dueDate: f.dueDate,
                  notes: f.notes || f.reason || '',
                }))
              : [],
            recentSalesSample: perms.canSeeSales
              ? activeSales.slice(0, 12).map((s) => ({
                  date: getSaleDateStr(s),
                  receipt: s.receiptNumber,
                  total: s.totalAmount,
                  paid: s.amountPaid,
                  status: s.status,
                  customer: s.customerName,
                  staff: s.soldByName,
                }))
              : [],
          },
        };
      };

      let systemInstruction = '';
      let snapshotSummary: Record<string, unknown> = {};
      let hasCustomKnowledge = false;
      let roleScope = 'shop_staff';

      if (requestedScope === 'platform_admin') {
        if (!adminEval.isSystemAdmin) {
          res.status(403).json({ error: 'Platform Admin scope is restricted to Super Administrators.' });
          return;
        }
        roleScope = 'super_admin';
        const [allTenants, allUsers] = await Promise.all([
          fetchFirestoreCollectionAllAsUser('tenants', caller.token, 200, 500),
          fetchFirestoreCollectionAllAsUser('users', caller.token, 200, 800),
        ]);
        const activeTenants = allTenants.filter((t) => t.subscriptionStatus === 'active').length;
        const trialTenants = allTenants.filter((t) => t.subscriptionStatus === 'trial').length;
        const expiredTenants = allTenants.filter(
          (t) => t.subscriptionStatus === 'expired' || t.subscriptionStatus === 'suspended'
        ).length;
        const byType: Record<string, number> = {};
        for (const t of allTenants) {
          const bt = String(t.businessType || 'unknown');
          byType[bt] = (byType[bt] || 0) + 1;
        }
        snapshotSummary = {
          totalShops: allTenants.length,
          activeShops: activeTenants,
          trialShops: trialTenants,
          expiredOrSuspendedShops: expiredTenants,
          totalRegisteredUsers: allUsers.length,
          businessTypeBreakdown: byType,
        };
        systemInstruction = `You are Msaidizi, the FERTICARE ERP Platform Intelligence Assistant for the Super Administrator.
Answer strictly from the real platform summary below. Never fabricate shops, revenue, or user counts.
When drafting announcements or SMS broadcasts, wrap ready-to-send text inside ---DRAFT--- and ---END DRAFT--- markers so the admin can review and confirm before sending.

LIVE PLATFORM SNAPSHOT (JSON):
${JSON.stringify({
  asOfDate: todayIso,
  summary: snapshotSummary,
  shopsSample: allTenants.slice(0, 40).map((t) => ({
    name: t.name,
    owner: t.ownerName,
    businessType: t.businessType,
    region: t.region,
    subscriptionStatus: t.subscriptionStatus,
    subscriptionEndDate: t.subscriptionEndDate,
  })),
})}`;
      } else if (requestedScope === 'all_shops') {
        const candidateIds = Array.isArray(rawOwnedShopIds)
          ? Array.from(
              new Set(
                rawOwnedShopIds
                  .filter((id): id is string => typeof id === 'string' && VALID_ID_REGEX.test(id))
                  .slice(0, 15)
              )
            )
          : [];
        if (typeof tenantId === 'string' && VALID_ID_REGEX.test(tenantId) && !candidateIds.includes(tenantId)) {
          candidateIds.unshift(tenantId);
        }

        const verifiedShops: Array<{ id: string; doc: Record<string, unknown> }> = [];
        for (const sid of candidateIds.slice(0, 12)) {
          const tDoc = await fetchFirestoreDocAsUser(`tenants/${sid}`, caller.token).catch(() => null);
          if (!tDoc) continue;
          const isOwnerOfShop = adminEval.isSystemAdmin || String(tDoc.ownerId || '') === caller.uid;
          if (!isOwnerOfShop) continue;
          verifiedShops.push({ id: sid, doc: tDoc });
        }

        if (verifiedShops.length === 0) {
          res.status(403).json({
            error: 'ALL MY SHOPS analysis is restricted to verified Shop Owners and Super Administrators.',
          });
          return;
        }

        roleScope = adminEval.isSystemAdmin ? 'super_admin' : 'shop_owner';
        const fullOwnerPerms = {
          canSeeFinancialCosts: true,
          canSeeSales: true,
          canSeeInventory: true,
          canSeeExpenses: true,
          canSeeDebts: true,
          canSeeCustomers: true,
          canSeeFollowUps: true,
          canSeeSavings: true,
        };

        const shopResults = await Promise.all(
          verifiedShops.map((s) => computeShopAnalytics(s.id, s.doc, fullOwnerPerms))
        );

        const primaryCurrency = shopResults[0]?.currency || 'TZS';
        const consolidated = {
          totalShopsAnalyzed: shopResults.length,
          currency: primaryCurrency,
          todayRevenue: shopResults.reduce((acc, r) => acc + Number(r.metrics.todayRevenue || 0), 0),
          thisMonthRevenue: shopResults.reduce((acc, r) => acc + Number(r.metrics.thisMonthRevenue || 0), 0),
          lastMonthRevenue: shopResults.reduce((acc, r) => acc + Number(r.metrics.lastMonthRevenue || 0), 0),
          thisMonthExpenses: shopResults.reduce((acc, r) => acc + Number(r.metrics.thisMonthExpenses || 0), 0),
          thisMonthNetProfit: shopResults.reduce((acc, r) => acc + Number(r.metrics.thisMonthNetProfit || 0), 0),
          totalRevenueAllTime: shopResults.reduce((acc, r) => acc + Number(r.metrics.totalRevenue || 0), 0),
          totalGrossProfitAllTime: shopResults.reduce((acc, r) => acc + Number(r.metrics.grossProfit || 0), 0),
          totalOutstandingDebts: shopResults.reduce((acc, r) => acc + Number(r.metrics.outstandingDebts || 0), 0),
          totalLowStockItems: shopResults.reduce((acc, r) => acc + Number(r.metrics.lowStockCount || 0), 0),
        };
        snapshotSummary = consolidated;
        hasCustomKnowledge = shopResults.some((r) => r.hasCustomKnowledge);

        systemInstruction = `You are Msaidizi, the FERTICARE ERP Multi-Shop Executive Advisor for this Shop Owner's portfolio (${shopResults.length} verified shops).
You ONLY analyze the owner's authorized shops provided below. Never fabricate figures or reference shops outside this owner's account.
Savings & Investment (Akiba na Uwekezaji) are separate asset movements and NOT operating expenses or sales revenue.
Compare shops clearly by name and location, highlight top performers, identify restock priorities, rising expenses, and overdue customer debts.
Format currency amounts cleanly in ${primaryCurrency}. Match the user's language (English or Kiswahili).
When drafting a customer reminder SMS, WhatsApp message, or restock order list, wrap the ready-to-use text inside ---DRAFT--- and ---END DRAFT--- markers so the owner can review and confirm before acting.

CONSOLIDATED MULTI-SHOP SNAPSHOT (JSON):
${JSON.stringify({
  asOfDate: todayIso,
  consolidated,
  perShopBreakdown: shopResults.map((r) => ({
    ...r.snapshot,
    customKnowledgeSummary: r.shopAiKnowledge?.businessDescription || undefined,
  })),
})}`;
      } else {
        // Single-shop scope with strict server-side role & permission isolation
        const tid = tenantId as string;
        const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tid}`, caller.token);
        if (!tenantDoc) {
          res.status(404).json({ error: 'Tenant shop not found.' });
          return;
        }
        if (!(await isTenantSubscriptionActive(tenantDoc, caller))) {
          res.status(402).json({
            error: 'Shop subscription is expired or suspended. Renew your plan to use the AI Business Assistant.',
          });
          return;
        }

        const isOwnerOrAdmin = adminEval.isSystemAdmin || String(tenantDoc.ownerId || '') === caller.uid;
        let empDoc: Record<string, unknown> | null = null;
        if (!isOwnerOrAdmin) {
          empDoc = await fetchFirestoreDocAsUser(`tenants/${tid}/employees/${caller.uid}`, caller.token).catch(
            () => null
          );
          if (!empDoc || empDoc.isActive === false) {
            res.status(403).json({ error: 'Access denied: you are not an active member of this shop.' });
            return;
          }
        }

        roleScope = adminEval.isSystemAdmin
          ? 'super_admin'
          : isOwnerOrAdmin
            ? 'shop_owner'
            : String(empDoc?.role || 'shop_staff');

        const perms = {
          // STRICT: Buying costs, COGS, and profit margins are NEVER exposed to staff
          canSeeFinancialCosts: isOwnerOrAdmin,
          canSeeSales: isOwnerOrAdmin || Boolean(empDoc?.canManageSales) || Boolean(empDoc?.canViewReports),
          canSeeInventory: isOwnerOrAdmin || Boolean(empDoc?.canManageInventory) || Boolean(empDoc?.canManageSales),
          canSeeExpenses: isOwnerOrAdmin || Boolean(empDoc?.canManageExpenses) || Boolean(empDoc?.canViewReports),
          canSeeDebts: isOwnerOrAdmin || Boolean(empDoc?.canManageDebts) || Boolean(empDoc?.canViewReports),
          canSeeCustomers: isOwnerOrAdmin || Boolean(empDoc?.canManageCustomers) || Boolean(empDoc?.canManageSales),
          canSeeFollowUps: isOwnerOrAdmin || Boolean(empDoc?.canManageFollowUps) || Boolean(empDoc?.canManageCustomers),
          canSeeSavings: isOwnerOrAdmin || Boolean(empDoc?.canManageSavings),
        };

        const result = await computeShopAnalytics(tid, tenantDoc, perms);
        snapshotSummary = result.metrics;
        hasCustomKnowledge = result.hasCustomKnowledge;

        const privacyRules: string[] = [];
        if (perms.canSeeFinancialCosts) {
          privacyRules.push('This user is an authorized Shop Owner / Administrator and may view buying costs, stock valuation at cost, and profit margins.');
        } else {
          privacyRules.push('STRICT PRIVACY RULE: This user is a staff member, NOT the owner. NEVER reveal, estimate, or speculate about buying prices, cost of goods sold, stock valuation at cost, or profit margins. Politely explain that buying costs and profit figures are restricted to the Shop Owner.');
        }
        if (!perms.canSeeExpenses) {
          privacyRules.push('STRICT PRIVACY RULE: This staff member does NOT have permission to view shop expenses or financial reports. Do NOT discuss or estimate expense totals.');
        }
        if (!perms.canSeeDebts) {
          privacyRules.push('STRICT PRIVACY RULE: This staff member does NOT have permission to view customer debts.');
        }

        const langPref = result.shopAiKnowledge?.preferredLanguage || 'bilingual';
        const langGuidance =
          langPref === 'sw'
            ? 'Prefer responding in clear, professional Kiswahili unless the user explicitly writes in English.'
            : langPref === 'en'
              ? 'Prefer responding in clear, professional English unless the user explicitly writes in Kiswahili.'
              : 'Respond in the same language as the user (English or Kiswahili).';

        systemInstruction = `You are Msaidizi, the FERTICARE ERP Business Intelligence Assistant for "${String(tenantDoc.name)}".
You ONLY analyze and answer using this shop's verified real-time business data and this shop's private Business Knowledge below.
Never fabricate sales, products, customers, policies, or numbers. Savings & Investment (Akiba na Uwekezaji) are separate asset movements and NOT operating expenses or sales revenue.
${privacyRules.join('\n')}
${langGuidance}
Format currency amounts cleanly in ${result.currency}. Keep answers concise, structured, and immediately actionable.
When drafting a customer reminder SMS, WhatsApp message, follow-up message, or supplier restock order list, wrap ONLY the ready-to-send text inside ---DRAFT--- and ---END DRAFT--- markers so the user can review, copy, and confirm before taking action.

${result.shopAiKnowledge ? `SHOP PRIVATE BUSINESS KNOWLEDGE & TRAINING (Follow these policies, SOPs, FAQs, and instructions faithfully):\n${JSON.stringify(result.shopAiKnowledge)}\n` : 'No custom Shop Business Knowledge has been configured yet in Shop Settings.\n'}
LIVE TENANT DATA SNAPSHOT (JSON):
${JSON.stringify(result.snapshot)}`;
      }

      const conversationPrompt =
        safeHistory.length > 0
          ? `${safeHistory.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`).join('\n')}\nUser: ${question.trim()}`
          : question.trim();

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: conversationPrompt,
        system_instruction: systemInstruction,
        store: false,
      });

      const answer = interaction.output_text?.trim() || 'No analysis returned. Please rephrase your question.';
      res.json({
        answer,
        snapshotSummary,
        scopeUsed: requestedScope,
        hasCustomKnowledge,
        roleScope,
      });
    } catch (err) {
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: `Database access denied while reading shop data (${err.firestoreDetail}). Please refresh your session and try again.`,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unexpected server error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Access denied: you do not have permission to analyze this shop.' });
        return;
      }
      if (msg === 'GEMINI_API_KEY_MISSING') {
        res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
        return;
      }
      console.error('AI Assistant Error:', msg);
      res.status(500).json({ error: `AI Assistant error: ${msg}` });
    }
  });

  // =========================================================
  // 4. MSAIDIZI CUSTOMER CARE FOLLOW-UP SUGGESTIONS (TENANT-ISOLATED)
  // =========================================================

  app.post('/api/ai/follow-up-suggestions', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return;
      }
      const { tenantId } = req.body as { tenantId?: unknown };
      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }
      if (!getGeminiApiKey()) {
        res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
        return;
      }

      const [tenant, customers, sales, debts, followUps] = await Promise.all([
        fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/customers`, caller.token, 120),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/sales`, caller.token, 120),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/debts`, caller.token, 100),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/followUps`, caller.token, 100),
      ]);

      if (!tenant) {
        res.status(404).json({ error: 'Shop not found.' });
        return;
      }
      if (!(await isTenantSubscriptionActive(tenant, caller))) {
        res.status(402).json({
          error: 'Shop subscription is expired or suspended. Renew your plan to generate Msaidizi follow-up recommendations.',
        });
        return;
      }

      const activeCustomers = customers.filter((c) => c.archived !== true);
      if (activeCustomers.length === 0) {
        res.json({
          suggestions: [],
          summary: 'No customers recorded yet. Register your first customer to receive Msaidizi care follow-up recommendations.',
        });
        return;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const compactCustomers = activeCustomers.slice(0, 60).map((c) => {
        const custSales = sales.filter((s) => s.customerId === c.id && s.status !== 'cancelled');
        const lastSale = custSales[0];
        const openDebt = debts
          .filter((d) => d.customerId === c.id && d.status !== 'settled')
          .reduce((acc, d) => acc + Number(d.balance || 0), 0);
        const existingOpenFollowUp = followUps.some(
          (f) => f.customerId === c.id && f.status !== 'completed'
        );
        return {
          customerId: c.id,
          name: c.fullName,
          phone: c.phone,
          type: c.customerType || 'existing',
          notes: String(c.notes || '').slice(0, 160),
          totalPurchases: Number(c.totalPurchases || 0),
          openDebt,
          lastPurchaseDate: lastSale ? String(lastSale.saleDate || '') : '',
          lastItems: lastSale && Array.isArray(lastSale.items)
            ? (lastSale.items as Array<Record<string, unknown>>).map((i) => String(i.name || '')).slice(0, 4).join(', ')
            : '',
          hasOpenFollowUp: existingOpenFollowUp,
        };
      });

      const allowedActionPairs: Array<{ code: string; label: string }> = [
        { code: 'call_customer', label: 'Call Customer' },
        { code: 'send_sms', label: 'Send SMS' },
        { code: 'send_whatsapp', label: 'Send WhatsApp Message' },
        { code: 'schedule_follow_up', label: 'Schedule Follow-Up' },
        { code: 'send_payment_reminder', label: 'Send Payment Reminder' },
        { code: 'send_product_info', label: 'Send Product Information' },
        { code: 'invite_to_shop', label: 'Invite Customer to Visit Shop' },
        { code: 'escalate_to_owner', label: 'Escalate to Shop Owner' },
        { code: 'mark_completed', label: 'Mark as Completed' },
        { code: 'no_further_action', label: 'No Further Action' },
      ];
      const allowedActionLabels = allowedActionPairs.map((p) => p.label);

      const prompt = `Today is ${todayIso}. Shop: "${String(tenant.name)}".
Analyze these real pharmacy/shop customer records and return STRICT JSON (no markdown fences) with shape:
{"summary":"1-2 sentence overview","suggestions":[{"customerId":"...","customerName":"...","customerPhone":"...","dueDate":"YYYY-MM-DD","reason":"short reason based strictly on their records","recommendedAction":"ONE OF THE EXACT PREDEFINED OPTIONS BELOW"}]}
CRITICAL: recommendedAction MUST be EXACTLY one of these 10 strings: ${JSON.stringify(allowedActionLabels)}.
Pick up to 6 highest-priority customers who need follow-up (e.g. refill check-in, fertility/medication care check-in, overdue balance follow-up, or potential customer conversion). Only reference real customerIds from the input.

CUSTOMERS JSON:
${JSON.stringify(compactCustomers)}`;

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        store: false,
      });

      const rawText = (interaction.output_text || '').trim();
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      try {
        const parsed = JSON.parse(cleaned) as {
          summary?: string;
          suggestions?: Array<Record<string, unknown>>;
        };
        const sanitizedSuggestions = (Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 8) : []).map((s) => {
          const rawAct = String(s.recommendedAction || '').trim().toLowerCase();
          const matched =
            allowedActionPairs.find((p) => p.label.toLowerCase() === rawAct || p.code === rawAct) ||
            (rawAct.includes('payment') || rawAct.includes('debt')
              ? allowedActionPairs[4]
              : rawAct.includes('whatsapp')
                ? allowedActionPairs[2]
                : rawAct.includes('sms')
                  ? allowedActionPairs[1]
                  : rawAct.includes('product')
                    ? allowedActionPairs[5]
                    : rawAct.includes('visit') || rawAct.includes('invite')
                      ? allowedActionPairs[6]
                      : rawAct.includes('escalate')
                        ? allowedActionPairs[7]
                        : allowedActionPairs[0]);
          return {
            ...s,
            recommendedAction: matched.label,
            recommendedActionCode: matched.code,
          };
        });
        res.json({
          summary: String(parsed.summary || 'Msaidizi analyzed your customer care records.'),
          suggestions: sanitizedSuggestions,
        });
      } catch {
        res.json({
          summary: rawText.slice(0, 400) || 'Msaidizi completed review.',
          suggestions: [],
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Not authorized for this shop.' });
        return;
      }
      if (msg === 'GEMINI_API_KEY_MISSING') {
        res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  // =========================================================
  // 5. WHATSAPP CLOUD API DISPATCH
  // =========================================================

  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return;
      }

      const { tenantId, toPhone, message } = req.body as {
        tenantId?: unknown;
        toPhone?: unknown;
        message?: unknown;
      };

      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }
      if (typeof toPhone !== 'string' || toPhone.trim().length < 6 || toPhone.length > 32) {
        res.status(400).json({ error: 'Valid recipient phone number is required.' });
        return;
      }
      if (typeof message !== 'string' || message.trim().length < 1 || message.length > 1000) {
        res.status(400).json({ error: 'Message must be between 1 and 1,000 characters.' });
        return;
      }

      const [tenant] = await Promise.all([
        fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/communications`, caller.token, 1),
      ]);
      if (!tenant) {
        res.status(404).json({ error: 'Tenant not found.' });
        return;
      }
      if (!(await isTenantSubscriptionActive(tenant, caller))) {
        res.status(402).json({
          error: 'Shop subscription is expired or suspended. Renew your subscription to send WhatsApp messages.',
        });
        return;
      }

      let settings: Record<string, unknown> | null = null;
      try {
        settings = await fetchFirestoreDocAsUser(`tenants/${tenantId}/settings/default`, caller.token);
      } catch {
        settings = null;
      }

      const normalizedPhone = normalizeTzPhone(toPhone) || toPhone.replace(/[^0-9]/g, '');
      const waDirectUrl = `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message.trim())}`;
      const apiToken = process.env.WHATSAPP_CLOUD_API_TOKEN;
      const phoneNumberId = typeof settings?.whatsappPhoneNumberId === 'string' ? settings.whatsappPhoneNumberId.trim() : '';

      if (
        settings?.whatsappProvider === 'whatsapp_cloud_api' &&
        apiToken &&
        /^[0-9]{5,30}$/.test(phoneNumberId)
      ) {
        const metaResp = await fetch(`https://graph.facebook.com/v20.0/${phoneNumberId}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: normalizedPhone,
            type: 'text',
            text: { body: message.trim() },
          }),
        });

        if (!metaResp.ok) {
          const errText = await metaResp.text();
          res.status(502).json({
            error: `WhatsApp Cloud API returned ${metaResp.status}: ${errText.slice(0, 200)}`,
            waDirectUrl,
          });
          return;
        }

        res.json({ status: 'sent', mode: 'whatsapp_cloud_api', waDirectUrl });
        return;
      }

      res.json({
        status: 'logged',
        mode: 'wa_me_direct',
        configured: Boolean(apiToken && phoneNumberId),
        waDirectUrl,
        notice: 'Message logged. Configure WHATSAPP_CLOUD_API_TOKEN and WhatsApp Phone Number ID in Settings for Cloud API dispatch, or launch directly in WhatsApp.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Server error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Not authorized for this shop.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  // =========================================================
  // 5. PUBLIC HOMEPAGE CONTACT FORM (SERVER-SIDE VALIDATION & ANTI-SPAM)
  // =========================================================
  const contactRateLimitMap = new Map<string, number[]>();
  const CONTACT_WINDOW_MS = 15 * 60 * 1000;
  const CONTACT_MAX_PER_WINDOW = 5;
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  app.post('/api/public/contact', async (req: Request, res: Response) => {
    try {
      const clientIp = String(
        req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown'
      )
        .split(',')[0]
        .trim();

      // Sliding window per-IP rate limiting
      const now = Date.now();
      const recent = (contactRateLimitMap.get(clientIp) || []).filter(
        (ts) => now - ts < CONTACT_WINDOW_MS
      );
      if (recent.length >= CONTACT_MAX_PER_WINDOW) {
        res.status(429).json({
          error:
            'Umetuma ujumbe mara nyingi kwa muda mfupi. Tafadhali subiri dakika chache kabla ya kujaribu tena. / Too many requests. Please wait a few minutes before trying again.',
        });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

      // Honeypot field check (bots fill hidden website field)
      const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
      if (honeypot.length > 0) {
        // Silently accept to avoid tipping off automated scrapers without saving spam
        res.status(200).json({ ok: true, id: 'ignored' });
        return;
      }

      // Minimum human interaction time check (>= 1.5s since form rendered)
      const formLoadedAt = Number(body.formLoadedAt || 0);
      if (Number.isFinite(formLoadedAt) && formLoadedAt > 0 && now - formLoadedAt < 1500) {
        res.status(400).json({
          error: 'Please take a moment to review your message before submitting.',
        });
        return;
      }

      const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 120) : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 200) : '';
      const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : '';
      const businessName =
        typeof body.businessName === 'string' ? body.businessName.trim().slice(0, 120) : '';
      const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 160) : '';
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
      const language = body.language === 'en' ? 'en' : 'sw';

      if (fullName.length < 2) {
        res.status(400).json({
          error:
            language === 'sw'
              ? 'Tafadhali weka jina lako kamili (angalau herufi 2).'
              : 'Please enter your full name (at least 2 characters).',
        });
        return;
      }
      if (!EMAIL_REGEX.test(email)) {
        res.status(400).json({
          error:
            language === 'sw'
              ? 'Tafadhali weka anwani sahihi ya barua pepe.'
              : 'Please enter a valid email address.',
        });
        return;
      }
      if (phone && !/^[+0-9()\-\s]{6,40}$/.test(phone)) {
        res.status(400).json({
          error:
            language === 'sw'
              ? 'Namba ya simu haiko katika muundo sahihi.'
              : 'Phone number format is invalid.',
        });
        return;
      }
      if (subject.length < 2) {
        res.status(400).json({
          error:
            language === 'sw'
              ? 'Tafadhali weka kichwa cha ujumbe.'
              : 'Please enter a message subject.',
        });
        return;
      }
      if (message.length < 10) {
        res.status(400).json({
          error:
            language === 'sw'
              ? 'Tafadhali andika ujumbe wenye angalau herufi 10.'
              : 'Please write a message of at least 10 characters.',
        });
        return;
      }

      // Link-flood spam heuristic
      const linkMatches = message.match(/https?:\/\/|www\./gi) || [];
      if (linkMatches.length > 3) {
        res.status(400).json({
          error:
            language === 'sw'
              ? 'Ujumbe wako una viungo vingi mno. Tafadhali punguza viungo na ujaribu tena.'
              : 'Your message contains too many links. Please remove extra links and try again.',
        });
        return;
      }

      const inquiryId = `inq_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents:commit`;
      const fullDocName = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/contactInquiries/${inquiryId}`;

      const fsResp = await fetch(commitUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: fullDocName,
                fields: {
                  fullName: toFirestoreValue(fullName),
                  email: toFirestoreValue(email),
                  phone: toFirestoreValue(phone),
                  businessName: toFirestoreValue(businessName),
                  subject: toFirestoreValue(subject),
                  message: toFirestoreValue(message),
                  language: toFirestoreValue(language),
                  status: toFirestoreValue('new'),
                  adminNotes: toFirestoreValue(''),
                },
              },
              currentDocument: { exists: false },
              updateTransforms: [
                {
                  fieldPath: 'createdAt',
                  setToServerValue: 'REQUEST_TIME',
                },
              ],
            },
          ],
        }),
      });

      if (!fsResp.ok) {
        const errText = await fsResp.text();
        console.error('Contact inquiry save failed:', fsResp.status, errText.slice(0, 240));
        res.status(502).json({
          error:
            language === 'sw'
              ? 'Imeshindikana kuhifadhi ujumbe wako kwa sasa. Tafadhali jaribu tena au tumia simu/barua pepe.'
              : 'Could not save your message right now. Please try again or reach out by phone/email.',
        });
        return;
      }

      recent.push(now);
      contactRateLimitMap.set(clientIp, recent);
      // Periodically prune stale map entries to avoid unbounded memory growth
      if (contactRateLimitMap.size > 500) {
        for (const [ip, timestamps] of contactRateLimitMap.entries()) {
          if (timestamps.every((ts) => now - ts >= CONTACT_WINDOW_MS)) {
            contactRateLimitMap.delete(ip);
          }
        }
      }

      res.status(201).json({
        ok: true,
        id: inquiryId,
      });
    } catch (err) {
      console.error('Public contact route error:', err);
      res.status(500).json({ error: 'Unexpected server error while submitting contact message.' });
    }
  });

  // =========================================================
  // 7. CENTRAL ENCRYPTED BACKUP & DATA RECOVERY CENTER (SUPER ADMIN)
  // =========================================================

  const BACKUP_ROOT = path.resolve(
    process.env.BACKUP_STORAGE_DIR?.trim() || path.resolve(__dirname, '.backups')
  );
  const BACKUP_MANIFEST_PATH = path.join(BACKUP_ROOT, 'manifest.json');
  const BACKUP_CONFIG_PATH = path.join(BACKUP_ROOT, 'config.json');

  const TENANT_BACKUP_MODULES = [
    'products',
    'productCosts',
    'publicProducts',
    'customers',
    'sales',
    'saleFinancials',
    'expenses',
    'expenseCategories',
    'debts',
    'debtPayments',
    'suppliers',
    'supplierTransactions',
    'savingsActivities',
    'savingsTransactions',
    'followUps',
    'dosageFollowUps',
    'noPurchaseFollowUps',
    'billingDocuments',
    'messageTemplates',
    'communications',
    'smsCampaigns',
    'smsConfig',
    'orders',
    'employees',
    'settings',
    'auditLogs',
    'importBatches',
    'stockMovements',
    'financeEntries',
  ] as const;

  interface BackupManifestItem {
    id: string;
    scope: 'full_platform' | 'single_shop';
    tenantId: string;
    tenantName: string;
    createdAt: string;
    createdByEmail: string;
    fileName: string;
    sizeBytes: number;
    checksumSha256: string;
    encrypted: boolean;
    cipher: string;
    tenantCount: number;
    totalRecords: number;
    moduleCounts: Record<string, number>;
    status: 'verified' | 'corrupted';
  }

  interface BackupScheduleConfig {
    intervalMinutes: number;
    retentionCount: number;
    autoScheduleEnabled: boolean;
    lastScheduledAttemptAt: string;
    lastScheduledNote: string;
  }

  function ensureBackupDir(): void {
    if (!fs.existsSync(BACKUP_ROOT)) {
      fs.mkdirSync(BACKUP_ROOT, { recursive: true, mode: 0o700 });
    }
  }

  function safeResolveBackupFile(fileName: string): string {
    const clean = path.basename(fileName);
    if (!/^[a-zA-Z0-9._-]{4,140}\.fcbak$/.test(clean)) {
      throw new Error('INVALID_BACKUP_FILENAME');
    }
    const resolved = path.resolve(BACKUP_ROOT, clean);
    if (!resolved.startsWith(BACKUP_ROOT + path.sep)) {
      throw new Error('PATH_TRAVERSAL_BLOCKED');
    }
    return resolved;
  }

  function getBackupKey(): Buffer {
    const raw =
      process.env.BACKUP_ENCRYPTION_KEY ||
      process.env.SMS_ENCRYPTION_KEY ||
      process.env.GEMINI_API_KEY ||
      FALLBACK_EPHEMERAL_SECRET;
    return crypto.createHash('sha256').update(`ferticare_backup_v1:${raw}`).digest();
  }

  function readBackupManifest(): BackupManifestItem[] {
    ensureBackupDir();
    if (!fs.existsSync(BACKUP_MANIFEST_PATH)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(BACKUP_MANIFEST_PATH, 'utf-8'));
      return Array.isArray(parsed) ? (parsed as BackupManifestItem[]) : [];
    } catch {
      return [];
    }
  }

  function writeBackupManifest(items: BackupManifestItem[]): void {
    ensureBackupDir();
    fs.writeFileSync(BACKUP_MANIFEST_PATH, JSON.stringify(items, null, 2), { mode: 0o600 });
  }

  function readBackupConfig(): BackupScheduleConfig {
    ensureBackupDir();
    const defaults: BackupScheduleConfig = {
      intervalMinutes: 5,
      retentionCount: 30,
      autoScheduleEnabled: true,
      lastScheduledAttemptAt: '',
      lastScheduledNote:
        'Firestore Starter Tier uses authenticated Super Admin bearer tokens; automated 5-minute background snapshots run when a Super Admin session triggers scheduled polling or via manual on-demand backup. Download .fcbak archives regularly for off-server retention.',
    };
    if (!fs.existsSync(BACKUP_CONFIG_PATH)) return defaults;
    try {
      return { ...defaults, ...JSON.parse(fs.readFileSync(BACKUP_CONFIG_PATH, 'utf-8')) };
    } catch {
      return defaults;
    }
  }

  function writeBackupConfig(cfg: BackupScheduleConfig): void {
    ensureBackupDir();
    fs.writeFileSync(BACKUP_CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  }

  async function evaluateSuperAdminCaller(caller: VerifiedCaller): Promise<AdminAuthDiagnostics> {
    const hasValidUid = VALID_ID_REGEX.test(caller.uid);
    if (!hasValidUid) {
      return {
        uid: caller.uid,
        email: caller.email,
        emailVerified: caller.emailVerified,
        isSystemAdmin: false,
        canApproveOwnershipTransfers: false,
        matchedBy: 'none',
        hasAdminRecord: false,
        userProfileRole: null,
        reason: 'Authenticated Firebase UID is invalid.',
      };
    }

    if (!caller.emailVerified) {
      return {
        uid: caller.uid,
        email: caller.email,
        emailVerified: false,
        isSystemAdmin: false,
        canApproveOwnershipTransfers: false,
        matchedBy: 'none',
        hasAdminRecord: false,
        userProfileRole: null,
        reason: `Authenticated account ${caller.email || caller.uid} (UID: ${caller.uid}) has email_verified=false in its Firebase ID token. Please verify your email and sign out/in (or refresh your session token) before retrying.`,
      };
    }

    let hasAdminRecord = false;
    let userProfileRole: string | null = null;
    const firestoreLookupErrors: string[] = [];

    const [adminDocResult, userDocResult] = await Promise.all([
      fetchFirestoreDocAsUser(`admins/${caller.uid}`, caller.token)
        .then((doc) => ({ ok: true as const, doc }))
        .catch((err) => ({ ok: false as const, err })),
      fetchFirestoreDocAsUser(`users/${caller.uid}`, caller.token)
        .then((doc) => ({ ok: true as const, doc }))
        .catch((err) => ({ ok: false as const, err })),
    ]);

    if (adminDocResult.ok && adminDocResult.doc) {
      hasAdminRecord = true;
    } else if (!adminDocResult.ok) {
      const detail =
        adminDocResult.err instanceof FirestoreAccessError
          ? `${adminDocResult.err.firestorePath} (${adminDocResult.err.firestoreDetail})`
          : String(adminDocResult.err);
      firestoreLookupErrors.push(detail);
    }

    if (userDocResult.ok && userDocResult.doc) {
      const rawRole = userDocResult.doc.role;
      userProfileRole = typeof rawRole === 'string' && rawRole.trim() ? rawRole.trim() : null;
    } else if (!userDocResult.ok) {
      const detail =
        userDocResult.err instanceof FirestoreAccessError
          ? `${userDocResult.err.firestorePath} (${userDocResult.err.firestoreDetail})`
          : String(userDocResult.err);
      firestoreLookupErrors.push(detail);
    }

    if (hasAdminRecord) {
      return {
        uid: caller.uid,
        email: caller.email,
        emailVerified: true,
        isSystemAdmin: true,
        canApproveOwnershipTransfers: true,
        matchedBy: 'admins_collection',
        hasAdminRecord: true,
        userProfileRole,
        reason: `Authorized as System Admin via /admins/${caller.uid} record.`,
      };
    }

    if (userProfileRole === 'super_admin') {
      return {
        uid: caller.uid,
        email: caller.email,
        emailVerified: true,
        isSystemAdmin: true,
        canApproveOwnershipTransfers: true,
        matchedBy: 'users_super_admin_role',
        hasAdminRecord: false,
        userProfileRole: 'super_admin',
        reason: `Authorized as System Admin via /users/${caller.uid} role='super_admin'.`,
      };
    }

    const extraErr = firestoreLookupErrors.length > 0 ? ` Lookup details: ${firestoreLookupErrors.join('; ')}.` : '';
    return {
      uid: caller.uid,
      email: caller.email,
      emailVerified: true,
      isSystemAdmin: false,
      canApproveOwnershipTransfers: false,
      matchedBy: 'none',
      hasAdminRecord: false,
      userProfileRole,
      reason: `Authenticated account ${caller.email || caller.uid} (UID: ${caller.uid}) is not authorized as System Admin. Found /admins/${caller.uid}: missing; /users/${caller.uid}.role: ${userProfileRole ?? 'not set'}.${extraErr}`,
    };
  }

  async function requireSuperAdmin(req: Request): Promise<VerifiedAdminCaller> {
    const caller = await verifyFirebaseBearer(req);
    const diag = await evaluateSuperAdminCaller(caller);
    if (!diag.isSystemAdmin) {
      const code = diag.emailVerified ? 'ADMIN_ROLE_REQUIRED' : 'ADMIN_EMAIL_UNVERIFIED';
      throw new AdminAuthError(code, diag.reason, diag);
    }
    return {
      ...caller,
      adminVerificationSource: diag.matchedBy as Exclude<AdminVerificationSource, 'none'>,
      hasAdminRecord: diag.hasAdminRecord,
      userProfileRole: diag.userProfileRole,
    };
  }

  async function requireAuthorizedOwnershipAdmin(req: Request): Promise<VerifiedAdminCaller> {
    const caller = await verifyFirebaseBearer(req);
    const diag = await evaluateSuperAdminCaller(caller);
    if (!diag.emailVerified) {
      throw new AdminAuthError('ADMIN_EMAIL_UNVERIFIED', diag.reason, diag);
    }
    if (!diag.canApproveOwnershipTransfers) {
      throw new AdminAuthError(
        'ADMIN_ROLE_REQUIRED',
        `Only an authorized System Admin account with a verified email can approve or change shop ownership. Signed-in account: ${caller.email || 'unknown'} (UID: ${caller.uid}).`,
        diag
      );
    }
    return {
      ...caller,
      adminVerificationSource: diag.matchedBy as Exclude<AdminVerificationSource, 'none'>,
      hasAdminRecord: diag.hasAdminRecord,
      userProfileRole: diag.userProfileRole,
    };
  }

  async function fetchAllFirestoreCollectionAsUser(
    collectionPath: string,
    idToken: string
  ): Promise<Record<string, unknown>[]> {
    const all: Record<string, unknown>[] = [];
    let pageToken = '';
    for (let page = 0; page < 40; page++) {
      const qs = new URLSearchParams({ pageSize: '300' });
      if (pageToken) qs.set('pageToken', pageToken);
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${collectionPath}?${qs.toString()}`;
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (resp.status === 404) break;
      if (resp.status === 403 || resp.status === 401) {
        const detail = await parseFirestoreHttpErrorDetail(resp);
        logFirestoreAccessDenial('LIST', collectionPath, resp.status, detail);
        throw new FirestoreAccessError(resp.status, collectionPath, detail);
      }
      if (!resp.ok) break;
      const json = (await resp.json()) as {
        documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }>;
        nextPageToken?: string;
      };
      for (const docItem of json.documents ?? []) {
        all.push(parseFirestoreDoc(docItem));
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
    return all;
  }

  function encryptBackupArchive(payloadObj: unknown): {
    archiveBuffer: Buffer;
    checksumSha256: string;
  } {
    const plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf-8');
    const checksumSha256 = crypto.createHash('sha256').update(plaintext).digest('hex');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getBackupKey(), iv);
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const envelope = {
      format: 'ferticare_backup_v1',
      cipher: 'aes-256-gcm',
      checksumSha256,
      iv: iv.toString('base64'),
      tag: authTag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
    };
    return {
      archiveBuffer: Buffer.from(JSON.stringify(envelope), 'utf-8'),
      checksumSha256,
    };
  }

  function decryptAndVerifyBackupArchive(filePath: string): {
    verified: boolean;
    checksumSha256: string;
    payload: Record<string, unknown>;
  } {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const envelope = JSON.parse(raw) as {
      format?: string;
      checksumSha256?: string;
      iv?: string;
      tag?: string;
      ciphertext?: string;
    };
    if (
      envelope.format !== 'ferticare_backup_v1' ||
      !envelope.iv ||
      !envelope.tag ||
      !envelope.ciphertext ||
      !envelope.checksumSha256
    ) {
      throw new Error('CORRUPTED_ARCHIVE_ENVELOPE');
    }
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getBackupKey(),
      Buffer.from(envelope.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]);
    const actualHash = crypto.createHash('sha256').update(decrypted).digest('hex');
    const verified = actualHash === envelope.checksumSha256;
    if (!verified) {
      throw new Error('CHECKSUM_MISMATCH');
    }
    const payload = JSON.parse(decrypted.toString('utf-8')) as Record<string, unknown>;
    return { verified, checksumSha256: actualHash, payload };
  }

  function extractComparableTimeMs(record: Record<string, unknown> | null): number {
    if (!record) return 0;
    const raw = record.updatedAt ?? record.createdAt;
    if (typeof raw === 'string') {
      const ms = Date.parse(raw);
      return Number.isNaN(ms) ? 0 : ms;
    }
    return 0;
  }

  app.get('/api/admin/backups/status', async (req: Request, res: Response) => {
    try {
      await requireSuperAdmin(req);
      const manifest = readBackupManifest();
      const config = readBackupConfig();
      res.json({
        ok: true,
        storageDir: BACKUP_ROOT,
        encryption: 'AES-256-GCM + SHA-256',
        usingCustomEncryptionKey: Boolean(process.env.BACKUP_ENCRYPTION_KEY),
        config,
        backupCount: manifest.length,
        latestBackup: manifest[0] || null,
        ephemeralDiskWarning: !process.env.BACKUP_STORAGE_DIR,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/admin/backups/list', async (req: Request, res: Response) => {
    try {
      await requireSuperAdmin(req);
      const manifest = readBackupManifest().filter((m) => {
        try {
          return fs.existsSync(safeResolveBackupFile(m.fileName));
        } catch {
          return false;
        }
      });
      res.json({ ok: true, backups: manifest });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/admin/backups/config', async (req: Request, res: Response) => {
    try {
      await requireSuperAdmin(req);
      const { intervalMinutes, retentionCount, autoScheduleEnabled } = req.body as {
        intervalMinutes?: unknown;
        retentionCount?: unknown;
        autoScheduleEnabled?: unknown;
      };
      const current = readBackupConfig();
      const updated: BackupScheduleConfig = {
        ...current,
        intervalMinutes: Math.max(5, Math.min(1440, Math.round(Number(intervalMinutes) || current.intervalMinutes))),
        retentionCount: Math.max(5, Math.min(200, Math.round(Number(retentionCount) || current.retentionCount))),
        autoScheduleEnabled:
          typeof autoScheduleEnabled === 'boolean' ? autoScheduleEnabled : current.autoScheduleEnabled,
      };
      writeBackupConfig(updated);
      res.json({ ok: true, config: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/backups/run', async (req: Request, res: Response) => {
    try {
      const caller = await requireSuperAdmin(req);
      const { tenantId } = (req.body || {}) as { tenantId?: unknown };
      const targetTenantId =
        typeof tenantId === 'string' && tenantId.trim() && VALID_ID_REGEX.test(tenantId.trim())
          ? tenantId.trim()
          : '';

      ensureBackupDir();
      const createdAt = new Date().toISOString();
      const backupId = `bak_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const fileName = `${backupId}.fcbak`;
      const targetPath = safeResolveBackupFile(fileName);

      const tenantsToBackup: Record<string, unknown>[] = [];
      if (targetTenantId) {
        const docItem = await fetchFirestoreDocAsUser(`tenants/${targetTenantId}`, caller.token);
        if (!docItem) {
          res.status(404).json({ error: 'Target shop not found.' });
          return;
        }
        tenantsToBackup.push(docItem);
      } else {
        const allTenants = await fetchAllFirestoreCollectionAsUser('tenants', caller.token);
        tenantsToBackup.push(...allTenants);
      }

      const tenantData: Record<
        string,
        { tenant: Record<string, unknown>; collections: Record<string, Record<string, unknown>[]> }
      > = {};
      const moduleCounts: Record<string, number> = {};
      let totalRecords = 0;

      for (const t of tenantsToBackup) {
        const tid = String(t.id || '');
        if (!tid || !VALID_ID_REGEX.test(tid)) continue;
        const collections: Record<string, Record<string, unknown>[]> = {};
        for (const mod of TENANT_BACKUP_MODULES) {
          const rows = await fetchAllFirestoreCollectionAsUser(`tenants/${tid}/${mod}`, caller.token).catch(
            () => []
          );
          collections[mod] = rows;
          moduleCounts[mod] = (moduleCounts[mod] || 0) + rows.length;
          totalRecords += rows.length;
        }
        tenantData[tid] = { tenant: t, collections };
      }

      const platformCollections: Record<string, Record<string, unknown>[]> = {};
      if (!targetTenantId) {
        for (const pCol of [
          'subscriptionPlans',
          'subscriptionPayments',
          'platformSettings',
          'loginAds',
          'supportTickets',
          'platformNotifications',
          'supportAccessLogs',
        ]) {
          const rows = await fetchAllFirestoreCollectionAsUser(pCol, caller.token).catch(() => []);
          platformCollections[pCol] = rows;
          totalRecords += rows.length;
        }
      }

      const backupPayload = {
        backupId,
        createdAt,
        createdByUid: caller.uid,
        createdByEmail: caller.email,
        scope: targetTenantId ? 'single_shop' : 'full_platform',
        tenantId: targetTenantId,
        tenants: tenantData,
        platform: platformCollections,
      };

      const { archiveBuffer, checksumSha256 } = encryptBackupArchive(backupPayload);
      fs.writeFileSync(targetPath, archiveBuffer, { mode: 0o600 });

      const entry: BackupManifestItem = {
        id: backupId,
        scope: targetTenantId ? 'single_shop' : 'full_platform',
        tenantId: targetTenantId,
        tenantName: targetTenantId
          ? String(tenantsToBackup[0]?.name || targetTenantId)
          : `All Shops (${tenantsToBackup.length})`,
        createdAt,
        createdByEmail: caller.email,
        fileName,
        sizeBytes: archiveBuffer.length,
        checksumSha256,
        encrypted: true,
        cipher: 'AES-256-GCM',
        tenantCount: Object.keys(tenantData).length,
        totalRecords,
        moduleCounts,
        status: 'verified',
      };

      const cfg = readBackupConfig();
      const manifest = [entry, ...readBackupManifest()];
      // Enforce retention policy by removing oldest archives beyond retentionCount
      const kept = manifest.slice(0, cfg.retentionCount);
      const pruned = manifest.slice(cfg.retentionCount);
      for (const old of pruned) {
        try {
          const oldPath = safeResolveBackupFile(old.fileName);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch {
          // Ignore cleanup failure
        }
      }
      writeBackupManifest(kept);
      writeBackupConfig({ ...cfg, lastScheduledAttemptAt: createdAt });

      res.status(201).json({ ok: true, backup: entry });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backup failed';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/admin/backups/:backupId/download', async (req: Request, res: Response) => {
    try {
      await requireSuperAdmin(req);
      const manifest = readBackupManifest();
      const found = manifest.find((m) => m.id === req.params.backupId);
      if (!found) {
        res.status(404).json({ error: 'Backup not found.' });
        return;
      }
      const filePath = safeResolveBackupFile(found.fileName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Backup archive file missing from disk.' });
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${found.fileName}"`);
      res.sendFile(filePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/backups/:backupId/verify', async (req: Request, res: Response) => {
    try {
      await requireSuperAdmin(req);
      const manifest = readBackupManifest();
      const found = manifest.find((m) => m.id === req.params.backupId);
      if (!found) {
        res.status(404).json({ error: 'Backup not found.' });
        return;
      }
      const filePath = safeResolveBackupFile(found.fileName);
      const result = decryptAndVerifyBackupArchive(filePath);
      res.json({
        ok: true,
        verified: result.verified && result.checksumSha256 === found.checksumSha256,
        checksumSha256: result.checksumSha256,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(400).json({ ok: false, verified: false, error: msg });
    }
  });

  app.post('/api/admin/backups/:backupId/preview', async (req: Request, res: Response) => {
    try {
      await requireSuperAdmin(req);
      const manifest = readBackupManifest();
      const found = manifest.find((m) => m.id === req.params.backupId);
      if (!found) {
        res.status(404).json({ error: 'Backup not found.' });
        return;
      }
      const filePath = safeResolveBackupFile(found.fileName);
      const { verified, payload } = decryptAndVerifyBackupArchive(filePath);
      const tenantsObj = (payload.tenants || {}) as Record<
        string,
        { tenant: Record<string, unknown>; collections: Record<string, Record<string, unknown>[]> }
      >;
      const tenantSummaries = Object.entries(tenantsObj).map(([tid, entry]) => ({
        tenantId: tid,
        tenantName: String(entry.tenant?.name || tid),
        modules: Object.fromEntries(
          Object.entries(entry.collections || {}).map(([mod, rows]) => [mod, rows.length])
        ),
      }));
      res.json({
        ok: true,
        verified,
        backupId: found.id,
        createdAt: found.createdAt,
        tenants: tenantSummaries,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Preview failed';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/backups/:backupId/restore', async (req: Request, res: Response) => {
    try {
      const caller = await requireSuperAdmin(req);
      const { tenantId, modules, preserveNewer = true } = (req.body || {}) as {
        tenantId?: unknown;
        modules?: unknown;
        preserveNewer?: unknown;
      };
      const manifest = readBackupManifest();
      const found = manifest.find((m) => m.id === req.params.backupId);
      if (!found) {
        res.status(404).json({ error: 'Backup not found.' });
        return;
      }
      const filePath = safeResolveBackupFile(found.fileName);
      const { payload } = decryptAndVerifyBackupArchive(filePath);
      const tenantsObj = (payload.tenants || {}) as Record<
        string,
        { tenant: Record<string, unknown>; collections: Record<string, Record<string, unknown>[]> }
      >;

      const targetTenantIds =
        typeof tenantId === 'string' && tenantId.trim()
          ? [tenantId.trim()]
          : Object.keys(tenantsObj);
      const allowedModules =
        Array.isArray(modules) && modules.length > 0
          ? modules.filter((m): m is string => typeof m === 'string')
          : [...TENANT_BACKUP_MODULES];
      const keepNewer = preserveNewer !== false;

      let restoredDocs = 0;
      let skippedNewerDocs = 0;
      let failedDocs = 0;

      for (const tid of targetTenantIds) {
        const tBackup = tenantsObj[tid];
        if (!tBackup) continue;

        for (const mod of allowedModules) {
          const rows = tBackup.collections?.[mod];
          if (!Array.isArray(rows) || rows.length === 0) continue;
          for (const row of rows) {
            const docId = String(row.id || '');
            if (!docId || !VALID_ID_REGEX.test(docId)) continue;
            const docPath = `tenants/${tid}/${mod}/${docId}`;
            try {
              if (keepNewer) {
                const live = await fetchFirestoreDocAsUser(docPath, caller.token);
                if (live && extractComparableTimeMs(live) > extractComparableTimeMs(row)) {
                  skippedNewerDocs += 1;
                  continue;
                }
              }
              const fieldsToWrite = { ...row };
              delete fieldsToWrite.id;
              await commitFirestoreDocAsUser(docPath, fieldsToWrite, ['updatedAt'], caller.token);
              restoredDocs += 1;
            } catch {
              failedDocs += 1;
            }
          }
        }

        // Write restore audit log entry inside target tenant
        const auditId = `aud_rst_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        await commitFirestoreDocAsUser(
          `tenants/${tid}/auditLogs/${auditId}`,
          {
            tenantId: tid,
            actorUid: caller.uid,
            actorEmail: caller.email,
            actorName: caller.email,
            action: 'BACKUP_RESTORE',
            entityType: 'backup',
            entityId: found.id,
            summary: `Super Admin restored backup ${found.id} (${allowedModules.length} module(s), ${restoredDocs} restored, ${skippedNewerDocs} newer preserved)`,
          },
          ['createdAt'],
          caller.token
        ).catch(() => {});
      }

      res.json({
        ok: true,
        backupId: found.id,
        restoredDocs,
        skippedNewerDocs,
        failedDocs,
        preserveNewer: keepNewer,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore failed';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Super Admin access required.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  // =========================================================================
  // LOGIN IDENTIFIER RESOLVER (Email OR Registered Mobile Phone Number)
  // =========================================================================
  app.post('/api/auth/resolve-login-identifier', async (req: Request, res: Response) => {
    try {
      const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
      if (!checkLoginLookupRateLimit(clientIp)) {
        res.status(429).json({
          success: false,
          error: 'Too many login lookup attempts. Please wait a minute and try again.',
        });
        return;
      }

      const body = (req.body || {}) as { identifier?: unknown };
      const raw = typeof body.identifier === 'string' ? body.identifier.trim() : '';
      if (!raw || raw.length > 200) {
        res.status(400).json({
          success: false,
          error: 'Please enter a valid email address or mobile phone number.',
        });
        return;
      }

      // Direct email path
      if (raw.includes('@')) {
        const emailLower = raw.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)) {
          res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
          return;
        }
        res.json({
          success: true,
          type: 'email',
          email: emailLower,
          maskedEmail: maskEmailForUi(emailLower),
        });
        return;
      }

      // Mobile phone path (supports +255..., 255..., 07..., 06..., 7..., etc.)
      const normalizedPhone = normalizeTzPhone(raw);
      if (!normalizedPhone || !VALID_ID_REGEX.test(normalizedPhone)) {
        res.status(400).json({
          success: false,
          error: 'Invalid phone number format. Use 07XXXXXXXX, 06XXXXXXXX, +2557XXXXXXXX, or your email address.',
        });
        return;
      }

      const phoneDoc = await fetchPublicFirestoreDoc(`phoneLoginIndex/${normalizedPhone}`);
      const resolvedEmail =
        phoneDoc && typeof phoneDoc.email === 'string' ? phoneDoc.email.trim().toLowerCase() : '';

      if (!resolvedEmail) {
        res.status(404).json({
          success: false,
          errorCode: 'PHONE_NOT_LINKED',
          error:
            'No account was found for that mobile phone number. If you registered earlier with email, sign in once with your email to link your phone number automatically.',
        });
        return;
      }

      res.json({
        success: true,
        type: 'phone',
        phoneKey: normalizedPhone,
        email: resolvedEmail,
        maskedEmail: maskEmailForUi(resolvedEmail),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify login identifier.';
      res.status(500).json({ success: false, error: msg });
    }
  });

  // =========================================================================
  // SECURE SHOP OWNERSHIP TRANSFER WORKFLOW (Server-Side Verified & Atomic)
  // Supports Option 1 (Direct Admin), Option 2 (Admin Invitation), Option 3 (Owner Request)
  // =========================================================================

  // 1. Option 3 — Verified non-staff user submits a request to claim ownership of an existing shop
  app.post('/api/ownership-transfers/request', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified || !caller.email) {
        res.status(403).json({
          success: false,
          error: 'Please verify your email address before submitting a shop ownership transfer request.',
        });
        return;
      }

      const body = (req.body || {}) as {
        shopName?: unknown;
        fullName?: unknown;
        contactPhone?: unknown;
        currentOwnerInfo?: unknown;
        reason?: unknown;
        supportingInfo?: unknown;
        notes?: unknown;
      };
      const shopName = typeof body.shopName === 'string' ? body.shopName.trim().slice(0, 120) : '';
      const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 120) : '';
      const contactPhone = typeof body.contactPhone === 'string' ? body.contactPhone.trim().slice(0, 40) : '';
      const currentOwnerInfo = typeof body.currentOwnerInfo === 'string' ? body.currentOwnerInfo.trim().slice(0, 200) : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      const supportingInfo = typeof body.supportingInfo === 'string' ? body.supportingInfo.trim().slice(0, 500) : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

      if (shopName.length < 2) {
        res.status(400).json({ success: false, error: 'Please enter the exact existing shop name (at least 2 characters).' });
        return;
      }
      if (fullName.length < 2) {
        res.status(400).json({ success: false, error: 'Please enter your full name.' });
        return;
      }
      if (contactPhone.length < 5) {
        res.status(400).json({ success: false, error: 'Please enter a valid contact phone number.' });
        return;
      }

      const normalizedShopName = normalizeShopNameKey(shopName);
      if (!normalizedShopName || !VALID_ID_REGEX.test(normalizedShopName)) {
        res.status(400).json({ success: false, error: 'Shop name must contain letters or numbers.' });
        return;
      }

      // Confirm user profile exists and enforce that shop staff CANNOT initiate ownership transfers
      const userDoc = await fetchFirestoreDocAsUser(`users/${caller.uid}`, caller.token);
      if (!userDoc) {
        res.status(400).json({
          success: false,
          error: 'Your user profile is still initializing. Please refresh the page and try again.',
        });
        return;
      }
      if (String(userDoc.role || '') === 'shop_staff') {
        res.status(403).json({
          success: false,
          error: 'Staff accounts cannot initiate shop ownership transfer requests. Please use the shop owner personal account.',
        });
        return;
      }
      const existingTenantId = typeof userDoc.tenantId === 'string' ? userDoc.tenantId.trim() : '';
      if (existingTenantId && VALID_ID_REGEX.test(existingTenantId)) {
        const empDoc = await fetchFirestoreDocAsUser(`tenants/${existingTenantId}/employees/${caller.uid}`, caller.token).catch(() => null);
        if (empDoc && empDoc.isActive === true) {
          res.status(403).json({
            success: false,
            error: 'Active staff members cannot initiate shop ownership transfers.',
          });
          return;
        }
      }

      // Check duplicate pending lock for this shop name (zero PII exposed)
      const existingLock = await fetchFirestoreDocAsUser(`ownershipTransferLocks/${normalizedShopName}`, caller.token).catch(() => null);
      if (existingLock && String(existingLock.status || '') === 'pending') {
        res.status(409).json({
          success: false,
          error: 'A pending ownership transfer request or invitation already exists for this shop. Please wait for System Admin review.',
        });
        return;
      }

      const requestId = `otr_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const auditId = `aud_otr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

      const reqFields: Record<string, unknown> = {
        transferMethod: 'owner_request',
        requestedShopName: shopName,
        normalizedShopName,
        requestedByUid: caller.uid,
        requestedByEmail: caller.email,
        requestedByEmailVerified: true,
        requestedFullName: fullName,
        contactPhone,
        status: 'pending',
      };
      if (currentOwnerInfo) reqFields.currentOwnerInfo = currentOwnerInfo;
      if (reason) reqFields.reason = reason;
      if (supportingInfo) reqFields.supportingInfo = supportingInfo;
      if (notes) reqFields.notes = notes;

      await commitFirestoreBatchAsUser(
        [
          {
            docPath: `ownershipTransferRequests/${requestId}`,
            fields: reqFields,
            serverTimestampFields: ['createdAt', 'updatedAt'],
            mustNotExist: true,
          },
          {
            docPath: `ownershipTransferLocks/${normalizedShopName}`,
            fields: {
              normalizedShopName,
              requestId,
              requestedByUid: caller.uid,
              status: 'pending',
            },
            serverTimestampFields: ['updatedAt'],
          },
          {
            docPath: `auditLogs/${auditId}`,
            fields: {
              tenantId: '',
              actorUid: caller.uid,
              actorEmail: caller.email,
              actorName: fullName,
              action: 'REQUEST_SHOP_OWNERSHIP_TRANSFER',
              entityType: 'ownershipTransfer',
              entityId: requestId,
              summary: `Option 3 ownership transfer requested for "${shopName}" by ${fullName} (${caller.email})`.slice(0, 400),
            },
            serverTimestampFields: ['createdAt'],
            mustNotExist: true,
          },
        ],
        caller.token
      );

      res.status(201).json({
        success: true,
        requestId,
        status: 'pending',
        message:
          'Your ownership transfer request has been submitted successfully. Your account will receive Shop Owner access after System Admin approval.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to submit ownership transfer request.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({
          success: false,
          error: 'Permission denied. Only verified non-staff accounts can submit ownership transfer requests, and duplicate pending requests for the same shop are blocked.',
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // 1b. Option 2 (Step 1) — System Admin creates an Ownership Transfer Invitation with a secure invite code
  app.post('/api/admin/ownership-transfers/invite', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedOwnershipAdmin(req);
      const body = (req.body || {}) as {
        tenantId?: unknown;
        inviteeIdentifier?: unknown;
        inviteeEmail?: unknown;
        inviteePhone?: unknown;
        notes?: unknown;
      };
      const tenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
      const rawIdentifier = typeof body.inviteeIdentifier === 'string' ? body.inviteeIdentifier.trim() : '';
      let inviteeEmail = typeof body.inviteeEmail === 'string' ? body.inviteeEmail.trim().toLowerCase().slice(0, 200) : '';
      let inviteePhone = typeof body.inviteePhone === 'string' ? body.inviteePhone.trim().slice(0, 40) : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

      if (!VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, error: 'Please select a valid shop.' });
        return;
      }

      if (rawIdentifier) {
        if (rawIdentifier.includes('@')) {
          inviteeEmail = rawIdentifier.toLowerCase().slice(0, 200);
        } else {
          const norm = normalizeTzPhone(rawIdentifier);
          if (!norm) {
            res.status(400).json({
              success: false,
              error: 'Please enter a valid recipient email address or mobile phone number.',
            });
            return;
          }
          inviteePhone = norm;
          const phoneDoc = await fetchPublicFirestoreDoc(`phoneLoginIndex/${norm}`).catch(() => null);
          if (phoneDoc && typeof phoneDoc.email === 'string' && phoneDoc.email.trim()) {
            inviteeEmail = phoneDoc.email.trim().toLowerCase().slice(0, 200);
          }
        }
      }

      if (!inviteeEmail && !inviteePhone) {
        res.status(400).json({
          success: false,
          error: 'Please enter the recipient email address or mobile phone number.',
        });
        return;
      }

      const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenantDoc) {
        res.status(404).json({ success: false, error: `Shop (${tenantId}) was not found.` });
        return;
      }
      const tenantName = String(tenantDoc.name || tenantId).trim().slice(0, 120);
      const normalizedShopName = normalizeShopNameKey(tenantName) || tenantId;

      const existingLock = await fetchFirestoreDocAsUser(`ownershipTransferLocks/${normalizedShopName}`, caller.token).catch(() => null);
      if (existingLock && String(existingLock.status || '') === 'pending') {
        res.status(409).json({
          success: false,
          error: `An active ownership transfer request or invitation already exists for "${tenantName}". Resolve or cancel it first.`,
        });
        return;
      }

      const codeSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
      const inviteCode = `OWN-${codeSuffix}`;
      const requestId = `inv_own_${codeSuffix.toLowerCase()}`;
      const auditId = `aud_oti_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

      const reqFields: Record<string, unknown> = {
        transferMethod: 'invitation',
        inviteCode,
        inviteeEmail,
        inviteePhone,
        initiatedByUid: caller.uid,
        initiatedByEmail: caller.email,
        requestedShopName: tenantName,
        normalizedShopName,
        matchedTenantId: tenantId,
        matchedTenantName: tenantName,
        previousOwnerUid: String(tenantDoc.ownerId || '').slice(0, 128),
        previousOwnerEmail: String(tenantDoc.ownerEmail || '').slice(0, 200),
        previousOwnerName: String(tenantDoc.ownerName || '').slice(0, 120),
        requestedByUid: '',
        requestedByEmail: '',
        requestedByEmailVerified: false,
        requestedFullName: '',
        contactPhone: '',
        status: 'invited',
      };
      if (notes) reqFields.notes = notes;

      await commitFirestoreBatchAsUser(
        [
          {
            docPath: `ownershipTransferRequests/${requestId}`,
            fields: reqFields,
            serverTimestampFields: ['createdAt', 'updatedAt'],
            mustNotExist: true,
          },
          {
            docPath: `ownershipTransferLocks/${normalizedShopName}`,
            fields: {
              normalizedShopName,
              requestId,
              requestedByUid: caller.uid,
              status: 'pending',
            },
            serverTimestampFields: ['updatedAt'],
          },
          {
            docPath: `auditLogs/${auditId}`,
            fields: {
              tenantId,
              actorUid: caller.uid,
              actorEmail: caller.email,
              actorName: caller.email,
              action: 'INVITE_SHOP_OWNERSHIP_TRANSFER',
              entityType: 'ownershipTransfer',
              entityId: requestId,
              summary: `Option 2 ownership transfer invitation (${inviteCode}) created for "${tenantName}" targeting ${inviteeEmail || inviteePhone}`.slice(0, 400),
            },
            serverTimestampFields: ['createdAt'],
            mustNotExist: true,
          },
        ],
        caller.token
      );

      res.status(201).json({
        success: true,
        requestId,
        inviteCode,
        tenantId,
        tenantName,
        inviteeEmail,
        inviteePhone,
        status: 'invited',
        message: `Invitation ${inviteCode} created for "${tenantName}". Share this code with the recipient. After they sign in and accept, give final approval to complete the transfer.`,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({
          success: false,
          errorCode: err.errorCode,
          error: err.diagnosticMessage,
          diagnostics: err.diagnostics,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to create ownership transfer invitation.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // 1c. Option 2 (Step 2) — Invited verified recipient accepts invitation (awaits System Admin Final Approval)
  app.post('/api/ownership-transfers/accept-invitation', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified || !caller.email) {
        res.status(403).json({
          success: false,
          error: 'Please verify your email address before accepting a shop ownership invitation.',
        });
        return;
      }

      const body = (req.body || {}) as {
        inviteCode?: unknown;
        requestId?: unknown;
        fullName?: unknown;
        contactPhone?: unknown;
      };
      const rawCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim().toUpperCase() : '';
      let requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
      if (!requestId && rawCode) {
        const cleanHex = rawCode.replace(/^OWN-?/i, '').replace(/[^A-Z0-9]/g, '').toLowerCase();
        if (cleanHex.length >= 4) {
          requestId = `inv_own_${cleanHex}`;
        }
      }
      if (!VALID_ID_REGEX.test(requestId)) {
        res.status(400).json({ success: false, error: 'Please enter a valid invitation code (e.g., OWN-A1B2C3).' });
        return;
      }

      const userDoc = await fetchFirestoreDocAsUser(`users/${caller.uid}`, caller.token);
      if (!userDoc) {
        res.status(400).json({ success: false, error: 'Your user profile is still initializing. Please refresh and try again.' });
        return;
      }
      if (String(userDoc.role || '') === 'shop_staff') {
        res.status(403).json({ success: false, error: 'Staff accounts cannot accept shop ownership invitations.' });
        return;
      }

      const reqDoc = await fetchFirestoreDocAsUser(`ownershipTransferRequests/${requestId}`, caller.token);
      if (!reqDoc) {
        res.status(404).json({
          success: false,
          error: 'Invitation not found or your email does not match the invited recipient.',
        });
        return;
      }
      if (String(reqDoc.status || '') !== 'invited') {
        res.status(400).json({
          success: false,
          error: `This invitation can no longer be accepted (current status: ${String(reqDoc.status)}).`,
        });
        return;
      }

      const expectedEmail = String(reqDoc.inviteeEmail || '').trim().toLowerCase();
      if (expectedEmail && expectedEmail !== caller.email.toLowerCase()) {
        res.status(403).json({
          success: false,
          error: 'This invitation was issued to a different email address.',
        });
        return;
      }

      const fullName =
        (typeof body.fullName === 'string' && body.fullName.trim()) ||
        (typeof userDoc.displayName === 'string' && userDoc.displayName.trim()) ||
        caller.email;
      const contactPhone =
        (typeof body.contactPhone === 'string' && body.contactPhone.trim()) ||
        (typeof userDoc.phone === 'string' && userDoc.phone.trim()) ||
        String(reqDoc.inviteePhone || '');

      if (contactPhone.length < 5) {
        res.status(400).json({ success: false, error: 'Please provide your contact phone number to accept this invitation.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const auditId = `aud_ota_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

      await commitFirestoreBatchAsUser(
        [
          {
            docPath: `ownershipTransferRequests/${requestId}`,
            fields: {
              requestedByUid: caller.uid,
              requestedByEmail: caller.email,
              requestedByEmailVerified: true,
              requestedFullName: fullName.slice(0, 120),
              contactPhone: contactPhone.slice(0, 40),
              acceptedAtIso: nowIso,
              status: 'accepted_by_recipient',
            },
            updateMaskFields: [
              'requestedByUid',
              'requestedByEmail',
              'requestedByEmailVerified',
              'requestedFullName',
              'contactPhone',
              'acceptedAtIso',
              'status',
            ],
            serverTimestampFields: ['updatedAt'],
          },
          {
            docPath: `auditLogs/${auditId}`,
            fields: {
              tenantId: String(reqDoc.matchedTenantId || ''),
              actorUid: caller.uid,
              actorEmail: caller.email,
              actorName: fullName.slice(0, 120),
              action: 'ACCEPT_OWNERSHIP_INVITATION',
              entityType: 'ownershipTransfer',
              entityId: requestId,
              summary: `Recipient ${fullName} (${caller.email}) accepted ownership invitation for "${String(reqDoc.requestedShopName || '')}". Awaiting System Admin final approval.`.slice(0, 400),
            },
            serverTimestampFields: ['createdAt'],
            mustNotExist: true,
          },
        ],
        caller.token
      );

      res.json({
        success: true,
        requestId,
        status: 'accepted_by_recipient',
        shopName: String(reqDoc.requestedShopName || ''),
        message: `You have accepted the ownership invitation for "${String(reqDoc.requestedShopName || '')}". System Admin will now perform final approval to activate your Shop Owner access.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to accept invitation.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN' || msg.startsWith('FIRESTORE_PERMISSION_DENIED')) {
        res.status(403).json({
          success: false,
          error: 'Permission denied. Verify you are signed in with the invited non-staff account.',
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // 2. Requesting user cancels their own pending ownership transfer request
  app.post('/api/ownership-transfers/:requestId/cancel', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, error: 'Verified account required.' });
        return;
      }
      const requestId = String(req.params.requestId || '').trim();
      if (!VALID_ID_REGEX.test(requestId)) {
        res.status(400).json({ success: false, error: 'Invalid request ID.' });
        return;
      }
      const reqDoc = await fetchFirestoreDocAsUser(`ownershipTransferRequests/${requestId}`, caller.token);
      if (!reqDoc) {
        res.status(404).json({ success: false, error: 'Ownership transfer request not found.' });
        return;
      }
      if (String(reqDoc.requestedByUid || '') !== caller.uid) {
        res.status(403).json({ success: false, error: 'You can only cancel your own ownership transfer request.' });
        return;
      }
      if (String(reqDoc.status || '') !== 'pending') {
        res.status(400).json({ success: false, error: `Cannot cancel a request with status "${String(reqDoc.status)}".` });
        return;
      }

      const normalizedShopName = String(reqDoc.normalizedShopName || '');
      const writes: FirestoreBatchWriteSpec[] = [
        {
          docPath: `ownershipTransferRequests/${requestId}`,
          fields: { status: 'cancelled' },
          updateMaskFields: ['status'],
          serverTimestampFields: ['updatedAt'],
        },
      ];

      if (normalizedShopName && VALID_ID_REGEX.test(normalizedShopName)) {
        const lockDoc = await fetchFirestoreDocAsUser(`ownershipTransferLocks/${normalizedShopName}`, caller.token).catch(() => null);
        if (lockDoc && String(lockDoc.status || '') === 'pending' && String(lockDoc.requestedByUid || '') === caller.uid) {
          writes.push({
            docPath: `ownershipTransferLocks/${normalizedShopName}`,
            fields: {
              normalizedShopName,
              requestId: String(lockDoc.requestId || requestId),
              requestedByUid: caller.uid,
              status: 'closed',
            },
            serverTimestampFields: ['updatedAt'],
          });
        }
      }

      // Commit in chunks of up to 8 shops (24 writes) so unique Firestore security-rule get() lookups stay well below the 20-lookup batch ceiling
      const WRITES_PER_CHUNK = 24;
      for (let offset = 0; offset < writes.length; offset += WRITES_PER_CHUNK) {
        await commitFirestoreBatchAsUser(writes.slice(offset, offset + WRITES_PER_CHUNK), caller.token);
      }
      res.json({ success: true, requestId, status: 'cancelled' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to cancel request.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ success: false, error: 'Permission denied.' });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // 3. Authorized System Admin ONLY approves and atomically transfers ownership of an existing shop
  app.post('/api/admin/ownership-transfers/:requestId/approve', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedOwnershipAdmin(req);
      const requestId = String(req.params.requestId || '').trim();
      if (!VALID_ID_REGEX.test(requestId)) {
        res.status(400).json({ success: false, error: 'Invalid request ID.' });
        return;
      }

      const body = (req.body || {}) as { tenantId?: unknown };
      const explicitTenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';

      const reqDoc = await fetchFirestoreDocAsUser(`ownershipTransferRequests/${requestId}`, caller.token);
      if (!reqDoc) {
        res.status(404).json({ success: false, error: 'Ownership transfer request not found.' });
        return;
      }
      const currentStatus = String(reqDoc.status || '');
      if (currentStatus !== 'pending' && currentStatus !== 'accepted_by_recipient') {
        res.status(400).json({
          success: false,
          error: `This transfer cannot be approved from status "${currentStatus}". Only pending requests or recipient-accepted invitations can be given final approval.`,
        });
        return;
      }

      const newOwnerUid = String(reqDoc.requestedByUid || '').trim();
      const newOwnerEmail = String(reqDoc.requestedByEmail || '').trim();
      const newOwnerFullName = String(reqDoc.requestedFullName || '').trim() || newOwnerEmail;
      const newOwnerPhone = String(reqDoc.contactPhone || '').trim();

      // Strict self-approval prevention
      if (!VALID_ID_REGEX.test(newOwnerUid) || newOwnerUid === caller.uid) {
        res.status(403).json({
          success: false,
          error: 'Self-approval of shop ownership transfers is strictly prohibited.',
        });
        return;
      }

      if (reqDoc.requestedByEmailVerified !== true) {
        res.status(400).json({
          success: false,
          error: 'The requesting user email must be verified before ownership can be transferred.',
        });
        return;
      }

      // Verify requesting user profile (create atomically during transfer if newly verified without a profile doc yet)
      const newOwnerUserDoc = await fetchFirestoreDocAsUser(`users/${newOwnerUid}`, caller.token).catch(() => null);
      if (newOwnerUserDoc) {
        if (
          typeof newOwnerUserDoc.email === 'string' &&
          newOwnerUserDoc.email.trim() &&
          newOwnerUserDoc.email.trim().toLowerCase() !== newOwnerEmail.toLowerCase()
        ) {
          res.status(400).json({
            success: false,
            error: 'Request email does not match the registered user profile.',
          });
          return;
        }
        if (String(newOwnerUserDoc.role || '') === 'shop_staff') {
          res.status(403).json({
            success: false,
            error: 'Staff accounts cannot receive shop ownership via transfer.',
          });
          return;
        }
      }

      // Load all tenants so we can validate exact shop match and check previous owner's other shops
      const allTenants = await fetchAllFirestoreCollectionAsUser('tenants', caller.token);
      let targetTenant: Record<string, unknown> | null = null;
      const resolvedTenantId = explicitTenantId || String(reqDoc.matchedTenantId || '').trim();
      if (resolvedTenantId) {
        if (!VALID_ID_REGEX.test(resolvedTenantId)) {
          res.status(400).json({ success: false, error: 'Invalid target shop ID.' });
          return;
        }
        targetTenant = allTenants.find((t) => String(t.id || '') === resolvedTenantId) || null;
      } else {
        const reqNorm = String(reqDoc.normalizedShopName || '');
        const matches = allTenants.filter((t) => normalizeShopNameKey(String(t.name || '')) === reqNorm);
        if (matches.length === 1) {
          targetTenant = matches[0];
        } else if (matches.length > 1) {
          res.status(400).json({
            success: false,
            error: 'Multiple existing shops match that name. Please select the exact target shop before approving.',
          });
          return;
        }
      }

      if (!targetTenant || !VALID_ID_REGEX.test(String(targetTenant.id || ''))) {
        res.status(404).json({
          success: false,
          error: 'Target existing shop not found. Please select the exact existing shop to transfer.',
        });
        return;
      }

      const tenantId = String(targetTenant.id);
      const tenantName = String(targetTenant.name || reqDoc.requestedShopName || 'Shop');
      const previousOwnerUid = String(targetTenant.ownerId || '').trim();
      const previousOwnerName = String(targetTenant.ownerName || '').trim();

      if (previousOwnerUid === newOwnerUid) {
        res.status(400).json({
          success: false,
          error: 'This user is already the registered owner of the selected shop.',
        });
        return;
      }

      // Prevent conflicting pending requests for the same target tenant
      const allRequests = await fetchAllFirestoreCollectionAsUser('ownershipTransferRequests', caller.token);
      const targetNorm = normalizeShopNameKey(tenantName);
      const conflictingPending = allRequests.find(
        (r) =>
          String(r.id || '') !== requestId &&
          String(r.status || '') === 'pending' &&
          (String(r.matchedTenantId || '') === tenantId || String(r.normalizedShopName || '') === targetNorm)
      );
      if (conflictingPending) {
        res.status(409).json({
          success: false,
          error: `Another pending transfer request (${String(conflictingPending.id)}) exists for "${tenantName}". Reject or resolve it first.`,
        });
        return;
      }

      // Load previous owner profile & verify whether previous owner is a System Admin
      let previousOwnerDoc: Record<string, unknown> | null = null;
      let previousOwnerIsAdmin = false;
      if (previousOwnerUid && VALID_ID_REGEX.test(previousOwnerUid)) {
        previousOwnerDoc = await fetchFirestoreDocAsUser(`users/${previousOwnerUid}`, caller.token).catch(() => null);
        if (String(previousOwnerDoc?.role || '') === 'super_admin') {
          previousOwnerIsAdmin = true;
        } else {
          const prevAdminDoc = await fetchFirestoreDocAsUser(`admins/${previousOwnerUid}`, caller.token).catch(() => null);
          if (prevAdminDoc) previousOwnerIsAdmin = true;
        }
      }

      const nowIso = new Date().toISOString();

      // Compute new owner's updated authorizedTenantIds (preserve any existing shops they already access)
      const existingNewOwnerAuth = Array.isArray(newOwnerUserDoc?.authorizedTenantIds)
        ? (newOwnerUserDoc.authorizedTenantIds as unknown[]).filter(
            (id): id is string => typeof id === 'string' && VALID_ID_REGEX.test(id)
          )
        : [];
      const newOwnerAuthSet = Array.from(new Set([...existingNewOwnerAuth, tenantId])).slice(0, 20);
      const newOwnerRole =
        String(newOwnerUserDoc?.role || '') === 'super_admin' ? 'super_admin' : 'shop_owner';
      const resolvedNewDisplayName =
        (typeof newOwnerUserDoc?.displayName === 'string' && newOwnerUserDoc.displayName.trim()) || newOwnerFullName;
      const resolvedNewPhone =
        (typeof newOwnerUserDoc?.phone === 'string' && newOwnerUserDoc.phone.trim()) || newOwnerPhone;

      const writes: FirestoreBatchWriteSpec[] = [
        // A. Update ONLY ownerId, ownerName, ownerEmail, updatedAt on existing tenant — ZERO existing data touched!
        {
          docPath: `tenants/${tenantId}`,
          fields: {
            ownerId: newOwnerUid,
            ownerName: newOwnerFullName.slice(0, 120),
            ownerEmail: newOwnerEmail.toLowerCase().slice(0, 200),
          },
          updateMaskFields: ['ownerId', 'ownerName', 'ownerEmail'],
          serverTimestampFields: ['updatedAt'],
        },
        // B. Grant Shop Owner role & link existing tenantId to new owner
        newOwnerUserDoc
          ? {
              docPath: `users/${newOwnerUid}`,
              fields: {
                role: newOwnerRole,
                tenantId,
                authorizedTenantIds: newOwnerAuthSet,
                displayName: resolvedNewDisplayName.slice(0, 120),
                phone: resolvedNewPhone.slice(0, 40),
              },
              updateMaskFields: ['role', 'tenantId', 'authorizedTenantIds', 'displayName', 'phone'],
              serverTimestampFields: ['updatedAt'],
            }
          : {
              docPath: `users/${newOwnerUid}`,
              fields: {
                uid: newOwnerUid,
                email: newOwnerEmail.slice(0, 200),
                displayName: resolvedNewDisplayName.slice(0, 120),
                phone: resolvedNewPhone.slice(0, 40),
                role: newOwnerRole,
                tenantId,
                authorizedTenantIds: newOwnerAuthSet,
              },
              serverTimestampFields: ['createdAt', 'updatedAt'],
            },
      ];

      // C. Update previous owner safely:
      //    - If System Admin: PRESERVE super_admin role! Only detach transferred tenantId.
      //    - If ordinary Shop Owner: detach transferred tenantId and switch to any remaining owned shop or clear role to customer.
      if (previousOwnerDoc && previousOwnerUid && previousOwnerUid !== newOwnerUid) {
        const prevAuthRaw = Array.isArray(previousOwnerDoc.authorizedTenantIds)
          ? (previousOwnerDoc.authorizedTenantIds as unknown[]).filter(
              (id): id is string => typeof id === 'string' && VALID_ID_REGEX.test(id) && id !== tenantId
            )
          : [];
        const otherOwnedTenants = allTenants
          .filter((t) => String(t.id || '') !== tenantId && String(t.ownerId || '') === previousOwnerUid)
          .map((t) => String(t.id));
        const nextPrevAuth = Array.from(new Set([...prevAuthRaw, ...otherOwnedTenants])).slice(0, 20);

        const prevCurrentTenant = String(previousOwnerDoc.tenantId || '');
        const nextPrevTenantId =
          prevCurrentTenant === tenantId ? nextPrevAuth[0] || '' : prevCurrentTenant;

        let nextPrevRole = String(previousOwnerDoc.role || 'customer');
        if (previousOwnerIsAdmin) {
          nextPrevRole = 'super_admin';
        } else if (otherOwnedTenants.length > 0) {
          nextPrevRole = 'shop_owner';
        } else if (nextPrevRole === 'shop_owner') {
          nextPrevRole = 'customer';
        }

        writes.push({
          docPath: `users/${previousOwnerUid}`,
          fields: {
            role: nextPrevRole,
            tenantId: nextPrevTenantId,
            authorizedTenantIds: nextPrevAuth,
          },
          updateMaskFields: ['role', 'tenantId', 'authorizedTenantIds'],
          serverTimestampFields: ['updatedAt'],
        });

        // Also deactivate any residual employee record for the previous owner on this shop
        const prevEmpDoc = await fetchFirestoreDocAsUser(
          `tenants/${tenantId}/employees/${previousOwnerUid}`,
          caller.token
        ).catch(() => null);
        if (prevEmpDoc && prevEmpDoc.isActive === true) {
          writes.push({
            docPath: `tenants/${tenantId}/employees/${previousOwnerUid}`,
            fields: {
              isActive: false,
            },
            updateMaskFields: ['isActive'],
            serverTimestampFields: ['updatedAt'],
          });
        }
      }

      // D. Mark transfer request approved with full audit metadata
      writes.push({
        docPath: `ownershipTransferRequests/${requestId}`,
        fields: {
          status: 'approved',
          matchedTenantId: tenantId,
          matchedTenantName: tenantName.slice(0, 120),
          previousOwnerUid: previousOwnerUid.slice(0, 128),
          previousOwnerEmail: String(previousOwnerDoc?.email || '').slice(0, 200),
          previousOwnerName: (previousOwnerName || String(previousOwnerDoc?.displayName || '')).slice(0, 120),
          approvedByUid: caller.uid,
          approvedByEmail: caller.email,
          reviewedAtIso: nowIso,
          transferredAtIso: nowIso,
        },
        updateMaskFields: [
          'status',
          'matchedTenantId',
          'matchedTenantName',
          'previousOwnerUid',
          'previousOwnerEmail',
          'previousOwnerName',
          'approvedByUid',
          'approvedByEmail',
          'reviewedAtIso',
          'transferredAtIso',
        ],
        serverTimestampFields: ['updatedAt'],
      });

      // E. Release duplicate-prevention lock
      const reqNormalizedKey = String(reqDoc.normalizedShopName || '');
      if (reqNormalizedKey && VALID_ID_REGEX.test(reqNormalizedKey)) {
        const lockDoc = await fetchFirestoreDocAsUser(`ownershipTransferLocks/${reqNormalizedKey}`, caller.token).catch(() => null);
        if (lockDoc && String(lockDoc.status || '') === 'pending') {
          writes.push({
            docPath: `ownershipTransferLocks/${reqNormalizedKey}`,
            fields: {
              normalizedShopName: reqNormalizedKey,
              requestId: String(lockDoc.requestId || requestId),
              requestedByUid: String(lockDoc.requestedByUid || newOwnerUid),
              status: 'closed',
            },
            serverTimestampFields: ['updatedAt'],
          });
        }
      }

      // F. Immutable Platform & Tenant Audit Logs
      const platformAuditId = `aud_trf_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const tenantAuditId = `aud_trft_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const auditSummary = `Transferred ownership of "${tenantName}" from ${String(previousOwnerDoc?.email || previousOwnerUid || 'previous_owner')} to ${newOwnerEmail} (Request ${requestId})`.slice(
        0,
        400
      );
      writes.push(
        {
          docPath: `auditLogs/${platformAuditId}`,
          fields: {
            tenantId,
            actorUid: caller.uid,
            actorEmail: caller.email,
            actorName: caller.email,
            action: 'TRANSFER_SHOP_OWNERSHIP',
            entityType: 'tenant',
            entityId: tenantId,
            summary: auditSummary,
            previousValue: previousOwnerUid.slice(0, 400),
            newValue: newOwnerUid.slice(0, 400),
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        },
        {
          docPath: `tenants/${tenantId}/auditLogs/${tenantAuditId}`,
          fields: {
            tenantId,
            actorUid: caller.uid,
            actorEmail: caller.email,
            actorName: caller.email,
            action: 'TRANSFER_SHOP_OWNERSHIP',
            entityType: 'tenant',
            entityId: tenantId,
            summary: auditSummary,
            previousValue: previousOwnerUid.slice(0, 400),
            newValue: newOwnerUid.slice(0, 400),
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        }
      );

      // G. Platform notification targeting the transferred shop so the new owner sees confirmation immediately
      const notifId = `ntf_trf_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      writes.push({
        docPath: `platformNotifications/${notifId}`,
        fields: {
          title: 'Shop Ownership Transfer Approved',
          message: `Ownership of "${tenantName}" has been officially transferred to ${newOwnerFullName} (${newOwnerEmail}). All existing shop data and settings have been preserved.`.slice(
            0,
            800
          ),
          targetTenantId: tenantId,
          severity: 'info',
          createdBy: caller.uid,
        },
        serverTimestampFields: ['createdAt'],
        mustNotExist: true,
      });

      await commitFirestoreBatchAsUser(writes, caller.token);

      res.json({
        success: true,
        status: 'approved',
        requestId,
        tenantId,
        tenantName,
        newOwnerUid,
        newOwnerEmail,
        previousOwnerUid,
        previousOwnerPreservedAsAdmin: previousOwnerIsAdmin,
        transferredAtIso: nowIso,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({
          success: false,
          errorCode: err.errorCode,
          error: err.diagnosticMessage,
          diagnostics: err.diagnostics,
        });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus === 401 ? 401 : 403).json({
          success: false,
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore rejected access to "${err.firestorePath}" (${err.firestoreDetail}). Confirm your System Admin session token is fresh and Firestore security rules are deployed.`,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Ownership transfer failed.';
      if (msg === 'UNAUTHENTICATED' || msg.startsWith('FIRESTORE_UNAUTHENTICATED')) {
        res.status(401).json({
          success: false,
          errorCode: 'UNAUTHENTICATED',
          error: 'Authentication required. Please sign in again as System Admin.',
        });
        return;
      }
      if (msg.startsWith('FIRESTORE_PERMISSION_DENIED')) {
        res.status(403).json({
          success: false,
          errorCode: 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore denied one of the ownership transfer updates (${msg.replace('FIRESTORE_PERMISSION_DENIED: ', '')}).`,
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // 4. Authorized System Admin ONLY rejects a pending ownership transfer request with a mandatory reason
  app.post('/api/admin/ownership-transfers/:requestId/reject', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedOwnershipAdmin(req);
      const requestId = String(req.params.requestId || '').trim();
      if (!VALID_ID_REGEX.test(requestId)) {
        res.status(400).json({ success: false, error: 'Invalid request ID.' });
        return;
      }

      const body = (req.body || {}) as { rejectionReason?: unknown };
      const rejectionReason = typeof body.rejectionReason === 'string' ? body.rejectionReason.trim().slice(0, 500) : '';
      if (rejectionReason.length < 3) {
        res.status(400).json({ success: false, error: 'Please provide a clear rejection reason (at least 3 characters).' });
        return;
      }

      const reqDoc = await fetchFirestoreDocAsUser(`ownershipTransferRequests/${requestId}`, caller.token);
      if (!reqDoc) {
        res.status(404).json({ success: false, error: 'Ownership transfer request not found.' });
        return;
      }
      const rejStatus = String(reqDoc.status || '');
      if (rejStatus !== 'pending' && rejStatus !== 'accepted_by_recipient' && rejStatus !== 'invited') {
        res.status(400).json({
          success: false,
          error: `This transfer has already been processed (status: ${rejStatus}).`,
        });
        return;
      }
      if (String(reqDoc.requestedByUid || '') === caller.uid) {
        res.status(403).json({ success: false, error: 'Self-review of ownership transfer requests is prohibited.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const auditId = `aud_otr_rej_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const writes: FirestoreBatchWriteSpec[] = [
        {
          docPath: `ownershipTransferRequests/${requestId}`,
          fields: {
            status: 'rejected',
            rejectionReason,
            approvedByUid: caller.uid,
            approvedByEmail: caller.email,
            reviewedAtIso: nowIso,
          },
          updateMaskFields: ['status', 'rejectionReason', 'approvedByUid', 'approvedByEmail', 'reviewedAtIso'],
          serverTimestampFields: ['updatedAt'],
        },
        {
          docPath: `auditLogs/${auditId}`,
          fields: {
            tenantId: '',
            actorUid: caller.uid,
            actorEmail: caller.email,
            actorName: caller.email,
            action: 'REJECT_SHOP_OWNERSHIP_TRANSFER',
            entityType: 'ownershipTransfer',
            entityId: requestId,
            summary: `Rejected ownership transfer request for "${String(reqDoc.requestedShopName || '')}" by ${String(reqDoc.requestedByEmail || '')}: ${rejectionReason}`.slice(
              0,
              400
            ),
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        },
      ];

      const reqNormalizedKey = String(reqDoc.normalizedShopName || '');
      if (reqNormalizedKey && VALID_ID_REGEX.test(reqNormalizedKey)) {
        const lockDoc = await fetchFirestoreDocAsUser(`ownershipTransferLocks/${reqNormalizedKey}`, caller.token).catch(() => null);
        if (lockDoc && String(lockDoc.status || '') === 'pending') {
          writes.push({
            docPath: `ownershipTransferLocks/${reqNormalizedKey}`,
            fields: {
              normalizedShopName: reqNormalizedKey,
              requestId: String(lockDoc.requestId || requestId),
              requestedByUid: String(lockDoc.requestedByUid || reqDoc.requestedByUid || ''),
              status: 'closed',
            },
            serverTimestampFields: ['updatedAt'],
          });
        }
      }

      await commitFirestoreBatchAsUser(writes, caller.token);

      res.json({
        success: true,
        status: 'rejected',
        requestId,
        rejectionReason,
        reviewedAtIso: nowIso,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({
          success: false,
          errorCode: err.errorCode,
          error: err.diagnosticMessage,
          diagnostics: err.diagnostics,
        });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus === 401 ? 401 : 403).json({
          success: false,
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore rejected access to "${err.firestorePath}" (${err.firestoreDetail}).`,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to reject request.';
      if (msg === 'UNAUTHENTICATED' || msg.startsWith('FIRESTORE_UNAUTHENTICATED')) {
        res.status(401).json({
          success: false,
          errorCode: 'UNAUTHENTICATED',
          error: 'Authentication required. Please sign in again as System Admin.',
        });
        return;
      }
      if (msg.startsWith('FIRESTORE_PERMISSION_DENIED')) {
        res.status(403).json({
          success: false,
          errorCode: 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore denied the rejection update (${msg.replace('FIRESTORE_PERMISSION_DENIED: ', '')}).`,
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // 5. System Admin Auth Diagnostics (strictly inspects only the authenticated caller's own claims & records)
  app.get('/api/admin/auth-status', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      const diagnostics = await evaluateSuperAdminCaller(caller);
      res.json({
        success: true,
        ...diagnostics,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication verification failed.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({
          success: false,
          errorCode: 'UNAUTHENTICATED',
          error: 'Missing, expired, or invalid Firebase ID token. Please sign in again.',
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // 6. Direct Authorized System Admin "Change Shop Owner" backend endpoint (atomic commit + live verification)
  app.post('/api/admin/change-shop-owner', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedOwnershipAdmin(req);
      const body = (req.body || {}) as {
        tenantId?: unknown;
        newOwnerUid?: unknown;
        newOwnerIdentifier?: unknown;
      };
      const cleanTenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
      let cleanNewOwnerUid = typeof body.newOwnerUid === 'string' ? body.newOwnerUid.trim() : '';
      const rawOwnerIdentifier = typeof body.newOwnerIdentifier === 'string' ? body.newOwnerIdentifier.trim() : '';

      if (!VALID_ID_REGEX.test(cleanTenantId)) {
        res.status(400).json({ success: false, error: 'Invalid Shop ID.' });
        return;
      }

      if (!cleanNewOwnerUid && rawOwnerIdentifier) {
        const allUsers = await fetchAllFirestoreCollectionAsUser('users', caller.token);
        const lowerIdent = rawOwnerIdentifier.toLowerCase();
        const normPhone = normalizeTzPhone(rawOwnerIdentifier);
        const found = allUsers.find((u) => {
          const uEmail = String(u.email || '').trim().toLowerCase();
          const uPhoneNorm = normalizeTzPhone(String(u.phone || ''));
          return (
            (uEmail && uEmail === lowerIdent) ||
            (normPhone && uPhoneNorm && uPhoneNorm === normPhone)
          );
        });
        if (!found || !VALID_ID_REGEX.test(String(found.id || ''))) {
          res.status(404).json({
            success: false,
            error: `No registered user found matching "${rawOwnerIdentifier}".`,
          });
          return;
        }
        cleanNewOwnerUid = String(found.id);
      }

      if (!VALID_ID_REGEX.test(cleanNewOwnerUid)) {
        res.status(400).json({ success: false, error: 'Invalid new owner user UID.' });
        return;
      }

      const [tenantDoc, newOwnerDoc, allTenants] = await Promise.all([
        fetchFirestoreDocAsUser(`tenants/${cleanTenantId}`, caller.token),
        fetchFirestoreDocAsUser(`users/${cleanNewOwnerUid}`, caller.token),
        fetchAllFirestoreCollectionAsUser('tenants', caller.token),
      ]);

      if (!tenantDoc) {
        res.status(404).json({ success: false, error: `Shop (${cleanTenantId}) was not found.` });
        return;
      }
      if (!newOwnerDoc) {
        res.status(404).json({ success: false, error: 'Selected user account was not found in registered users.' });
        return;
      }

      const tenantName = String(tenantDoc.name || cleanTenantId).trim() || cleanTenantId;
      const previousOwnerUid = String(tenantDoc.ownerId || '').trim();
      const newOwnerEmail = String(newOwnerDoc.email || '').trim().toLowerCase();
      const newOwnerName =
        (typeof newOwnerDoc.displayName === 'string' && newOwnerDoc.displayName.trim()) ||
        newOwnerEmail ||
        'Shop Owner';
      const newOwnerPhone = typeof newOwnerDoc.phone === 'string' ? newOwnerDoc.phone.trim() : '';

      if (!newOwnerEmail) {
        res.status(400).json({ success: false, error: 'Selected user does not have a valid registered email address.' });
        return;
      }
      if (previousOwnerUid === cleanNewOwnerUid) {
        res.status(400).json({
          success: false,
          error: `${newOwnerEmail} is already the current owner of "${tenantName}".`,
        });
        return;
      }

      let previousOwnerDoc: Record<string, unknown> | null = null;
      let previousOwnerIsAdmin = false;
      let prevEmpDoc: Record<string, unknown> | null = null;
      if (previousOwnerUid && VALID_ID_REGEX.test(previousOwnerUid)) {
        const [pDoc, pAdminDoc, pEmp] = await Promise.all([
          fetchFirestoreDocAsUser(`users/${previousOwnerUid}`, caller.token).catch(() => null),
          fetchFirestoreDocAsUser(`admins/${previousOwnerUid}`, caller.token).catch(() => null),
          fetchFirestoreDocAsUser(`tenants/${cleanTenantId}/employees/${previousOwnerUid}`, caller.token).catch(
            () => null
          ),
        ]);
        previousOwnerDoc = pDoc;
        prevEmpDoc = pEmp;
        previousOwnerIsAdmin = Boolean(
          String(previousOwnerDoc?.role || '') === 'super_admin' || Boolean(pAdminDoc)
        );
      }

      // Strictly NEVER grant System Admin privileges to ordinary shop owners or staff
      const assignedNewOwnerRole =
        String(newOwnerDoc.role || '') === 'super_admin' ? 'super_admin' : 'shop_owner';

      const existingNewAuth = Array.isArray(newOwnerDoc.authorizedTenantIds)
        ? (newOwnerDoc.authorizedTenantIds as unknown[]).filter(
            (id): id is string => typeof id === 'string' && VALID_ID_REGEX.test(id)
          )
        : [];
      const nextNewOwnerAuth = Array.from(new Set([...existingNewAuth, cleanTenantId])).slice(0, 20);
      const nowIso = new Date().toISOString();

      const writes: FirestoreBatchWriteSpec[] = [
        {
          docPath: `tenants/${cleanTenantId}`,
          fields: {
            ownerId: cleanNewOwnerUid,
            ownerName: newOwnerName.slice(0, 120),
            ownerEmail: newOwnerEmail.slice(0, 200),
          },
          updateMaskFields: ['ownerId', 'ownerName', 'ownerEmail'],
          serverTimestampFields: ['updatedAt'],
        },
        {
          docPath: `users/${cleanNewOwnerUid}`,
          fields: {
            role: assignedNewOwnerRole,
            tenantId: cleanTenantId,
            authorizedTenantIds: nextNewOwnerAuth,
            displayName: newOwnerName.slice(0, 120),
            phone: newOwnerPhone.slice(0, 40),
          },
          updateMaskFields: ['role', 'tenantId', 'authorizedTenantIds', 'displayName', 'phone'],
          serverTimestampFields: ['updatedAt'],
        },
      ];

      const prevOwnerEmail = String(previousOwnerDoc?.email || tenantDoc.ownerEmail || '').trim();
      if (previousOwnerDoc && previousOwnerUid && previousOwnerUid !== cleanNewOwnerUid) {
        const prevAuthRaw = Array.isArray(previousOwnerDoc.authorizedTenantIds)
          ? (previousOwnerDoc.authorizedTenantIds as unknown[]).filter(
              (id): id is string => typeof id === 'string' && VALID_ID_REGEX.test(id) && id !== cleanTenantId
            )
          : [];
        const otherOwnedTenants = allTenants
          .filter((t) => String(t.id || '') !== cleanTenantId && String(t.ownerId || '') === previousOwnerUid)
          .map((t) => String(t.id));
        const nextPrevAuth = Array.from(new Set([...prevAuthRaw, ...otherOwnedTenants])).slice(0, 20);
        const prevCurrentTenant = String(previousOwnerDoc.tenantId || '');
        const nextPrevTenantId = prevCurrentTenant === cleanTenantId ? nextPrevAuth[0] || '' : prevCurrentTenant;

        let nextPrevRole = String(previousOwnerDoc.role || 'customer');
        if (previousOwnerIsAdmin) {
          nextPrevRole = 'super_admin';
        } else if (otherOwnedTenants.length > 0) {
          nextPrevRole = 'shop_owner';
        } else if (nextPrevRole === 'shop_owner') {
          nextPrevRole = 'customer';
        }

        writes.push({
          docPath: `users/${previousOwnerUid}`,
          fields: {
            role: nextPrevRole,
            tenantId: nextPrevTenantId,
            authorizedTenantIds: nextPrevAuth,
          },
          updateMaskFields: ['role', 'tenantId', 'authorizedTenantIds'],
          serverTimestampFields: ['updatedAt'],
        });
      }

      if (prevEmpDoc && prevEmpDoc.isActive === true) {
        writes.push({
          docPath: `tenants/${cleanTenantId}/employees/${previousOwnerUid}`,
          fields: { isActive: false },
          updateMaskFields: ['isActive'],
          serverTimestampFields: ['updatedAt'],
        });
      }

      const platformAuditId = `aud_own_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const tenantAuditId = `aud_ownt_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const notifId = `ntf_own_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const auditSummary = `Changed owner of "${tenantName}" (${cleanTenantId}) from ${prevOwnerEmail || previousOwnerUid || 'previous_owner'} to ${newOwnerEmail} (${cleanNewOwnerUid})`.slice(
        0,
        400
      );

      writes.push(
        {
          docPath: `auditLogs/${platformAuditId}`,
          fields: {
            tenantId: cleanTenantId,
            actorUid: caller.uid,
            actorEmail: caller.email.slice(0, 200),
            actorName: caller.email.slice(0, 120),
            action: 'CHANGE_SHOP_OWNER',
            entityType: 'tenant',
            entityId: cleanTenantId,
            summary: auditSummary,
            previousValue: previousOwnerUid.slice(0, 400),
            newValue: cleanNewOwnerUid.slice(0, 400),
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        },
        {
          docPath: `tenants/${cleanTenantId}/auditLogs/${tenantAuditId}`,
          fields: {
            tenantId: cleanTenantId,
            actorUid: caller.uid,
            actorEmail: caller.email.slice(0, 200),
            actorName: caller.email.slice(0, 120),
            action: 'CHANGE_SHOP_OWNER',
            entityType: 'tenant',
            entityId: cleanTenantId,
            summary: auditSummary,
            previousValue: previousOwnerUid.slice(0, 400),
            newValue: cleanNewOwnerUid.slice(0, 400),
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        },
        {
          docPath: `platformNotifications/${notifId}`,
          fields: {
            title: 'Shop Ownership Assigned',
            message: `You have been assigned as the Shop Owner of "${tenantName}" (${newOwnerEmail}). All existing shop records, inventory, sales, customers, SMS settings, and subscription data have been preserved.`.slice(
              0,
              800
            ),
            targetTenantId: cleanTenantId,
            severity: 'info',
            createdBy: caller.uid,
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        }
      );

      await commitFirestoreBatchAsUser(writes, caller.token);

      // Post-commit live verification read-back
      const [verifiedTenant, verifiedNewOwner] = await Promise.all([
        fetchFirestoreDocAsUser(`tenants/${cleanTenantId}`, caller.token).catch(() => null),
        fetchFirestoreDocAsUser(`users/${cleanNewOwnerUid}`, caller.token).catch(() => null),
      ]);

      const tenantOwnerMatches =
        verifiedTenant?.ownerId === cleanNewOwnerUid &&
        String(verifiedTenant?.ownerEmail || '').toLowerCase() === newOwnerEmail;
      const userProfileMatches =
        verifiedNewOwner?.tenantId === cleanTenantId &&
        Array.isArray(verifiedNewOwner?.authorizedTenantIds) &&
        (verifiedNewOwner.authorizedTenantIds as unknown[]).includes(cleanTenantId) &&
        (verifiedNewOwner?.role === 'shop_owner' || verifiedNewOwner?.role === 'super_admin');
      const verified = Boolean(tenantOwnerMatches && userProfileMatches);

      res.json({
        success: true,
        tenantId: cleanTenantId,
        tenantName,
        newOwnerUid: cleanNewOwnerUid,
        newOwnerEmail,
        newOwnerName,
        newOwnerRole: assignedNewOwnerRole,
        previousOwnerUid,
        previousOwnerEmail: prevOwnerEmail,
        previousOwnerPreservedAsAdmin: previousOwnerIsAdmin,
        reassignedAtIso: nowIso,
        verified,
        verificationSummary: verified
          ? `Verified: ${newOwnerEmail} (UID: ${cleanNewOwnerUid}) now owns "${tenantName}" (${cleanTenantId}) with full Shop Owner permissions.`
          : 'Reassignment saved, but live verification read-back could not confirm every field. Please refresh and inspect the shop row.',
        authorizedBy: caller.adminVerificationSource,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({
          success: false,
          errorCode: err.errorCode,
          error: err.diagnosticMessage,
          diagnostics: err.diagnostics,
        });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus === 401 ? 401 : 403).json({
          success: false,
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore rejected access to "${err.firestorePath}" (${err.firestoreDetail}). Confirm your System Admin session is fresh and Firestore security rules are deployed.`,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to change shop owner.';
      if (msg === 'UNAUTHENTICATED' || msg.startsWith('FIRESTORE_UNAUTHENTICATED')) {
        res.status(401).json({
          success: false,
          errorCode: 'UNAUTHENTICATED',
          error: 'Authentication required. Please sign in again as System Admin.',
        });
        return;
      }
      if (msg.startsWith('FIRESTORE_PERMISSION_DENIED')) {
        res.status(403).json({
          success: false,
          errorCode: 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore denied the shop owner update (${msg.replace('FIRESTORE_PERMISSION_DENIED: ', '')}).`,
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // =========================================================================
  // SYSTEM ADMIN — SUBSCRIPTION DATE MANAGEMENT & PAYMENT APPROVAL
  // Enforces verified System Admin auth + strict date/status validation + atomic
  // Firestore batch commit (tenant + payment + immutable subscriptionHistory +
  // shop notification + platform audit log).
  // =========================================================================

  const VALID_SUBSCRIPTION_STATUSES = new Set(['trial', 'active', 'expired', 'suspended']);

  function parseIsoDateStrict(raw: unknown): Date | null {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const d = new Date(raw.trim());
    if (Number.isNaN(d.getTime())) return null;
    const yr = d.getUTCFullYear();
    if (yr < 2000 || yr > 2100) return null;
    return d;
  }

  function parseStoredTimestampOrNow(raw: unknown): Date {
    if (typeof raw === 'string' && raw.trim()) {
      const d = new Date(raw.trim());
      if (!Number.isNaN(d.getTime())) return d;
    }
    return new Date();
  }

  function clampText(val: unknown, maxLen: number): string {
    return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
  }

  function safeDocId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  }

  app.post('/api/admin/subscriptions/update-dates', async (req: Request, res: Response) => {
    try {
      const caller = await requireSuperAdmin(req);
      const body = (req.body || {}) as Record<string, unknown>;

      const tenantId = clampText(body.tenantId, 128);
      if (!tenantId || !/^[a-zA-Z0-9_-]{1,128}$/.test(tenantId)) {
        res.status(400).json({ success: false, error: 'A valid shop (tenant) ID is required.' });
        return;
      }

      const startDate = parseIsoDateStrict(body.startDateIso);
      const expiryDate = parseIsoDateStrict(body.expiryDateIso);
      const nextPaymentDueDate = body.nextPaymentDueDateIso
        ? parseIsoDateStrict(body.nextPaymentDueDateIso)
        : expiryDate;

      if (!startDate || !expiryDate || !nextPaymentDueDate) {
        res.status(400).json({
          success: false,
          error: 'Valid subscription start date, expiry date, and next payment due date are required.',
        });
        return;
      }
      if (expiryDate.getTime() <= startDate.getTime()) {
        res.status(400).json({
          success: false,
          error: 'Subscription expiry date and time must be strictly after the start date and time.',
        });
        return;
      }

      const subscriptionStatus = clampText(body.subscriptionStatus, 20);
      if (!VALID_SUBSCRIPTION_STATUSES.has(subscriptionStatus)) {
        res.status(400).json({
          success: false,
          error: 'Invalid subscription status. Allowed values: trial, active, expired, suspended.',
        });
        return;
      }

      const reason = clampText(body.reason, 500);
      if (reason.length < 3) {
        res.status(400).json({
          success: false,
          error: 'Please enter a clear reason for this subscription modification (at least 3 characters).',
        });
        return;
      }

      const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenantDoc) {
        res.status(404).json({ success: false, error: 'Target shop record was not found.' });
        return;
      }

      const tenantName = clampText(tenantDoc.name, 120) || 'Shop';
      const prevStatusRaw = clampText(tenantDoc.subscriptionStatus, 20);
      const prevStatus = VALID_SUBSCRIPTION_STATUSES.has(prevStatusRaw) ? prevStatusRaw : 'trial';
      const prevPlanId = clampText(tenantDoc.subscriptionPlanId, 128);
      const prevPlanName = clampText(tenantDoc.subscriptionPlanName, 80) || 'Trial';
      const prevStartDate = parseStoredTimestampOrNow(tenantDoc.subscriptionStartAt);
      const prevExpiryDate = parseStoredTimestampOrNow(tenantDoc.subscriptionExpiresAt);
      const prevNextDueRaw = tenantDoc.nextPaymentDueAt;
      const prevNextDueDate =
        typeof prevNextDueRaw === 'string' && prevNextDueRaw.trim()
          ? parseIsoDateStrict(prevNextDueRaw)
          : null;

      const newPlanId = clampText(body.subscriptionPlanId, 128) || prevPlanId;
      const newPlanName = clampText(body.subscriptionPlanName, 80) || prevPlanName;
      const durationDays = Math.max(
        1,
        Math.min(3650, Math.round((expiryDate.getTime() - startDate.getTime()) / 86_400_000))
      );

      let actionType = 'date_adjustment';
      if (newPlanId !== prevPlanId && newPlanName !== prevPlanName) {
        actionType = 'package_change';
      } else if (expiryDate.getTime() > prevExpiryDate.getTime() + 60_000) {
        actionType = 'extension';
      } else if (expiryDate.getTime() < prevExpiryDate.getTime() - 60_000) {
        actionType = 'shortening';
      } else if (subscriptionStatus !== prevStatus) {
        actionType = 'status_change';
      }

      const historyId = safeDocId('subhist');
      const notifId = safeDocId('ntf');
      const auditId = safeDocId('aud');
      const adminDisplayName = clampText(caller.email || 'System Admin', 120) || 'System Admin';
      const adminEmail = clampText(caller.email, 200);

      const historyFields: Record<string, unknown> = {
        tenantId,
        tenantName,
        actionType,
        previousPlanId: prevPlanId,
        previousPlanName: prevPlanName,
        newPlanId,
        newPlanName,
        previousStatus: prevStatus,
        newStatus: subscriptionStatus,
        previousStartAt: prevStartDate,
        previousExpiresAt: prevExpiryDate,
        newStartAt: startDate,
        newExpiresAt: expiryDate,
        newNextPaymentDueAt: nextPaymentDueDate,
        durationDays,
        adminUid: caller.uid,
        adminEmail,
        adminName: adminDisplayName,
        reason,
      };
      if (prevNextDueDate) {
        historyFields.previousNextPaymentDueAt = prevNextDueDate;
      }

      const isRestricted =
        subscriptionStatus === 'expired' ||
        subscriptionStatus === 'suspended' ||
        expiryDate.getTime() <= Date.now();

      await commitFirestoreBatchAsUser(
        [
          {
            docPath: `tenants/${tenantId}`,
            fields: {
              subscriptionPlanId: newPlanId,
              subscriptionPlanName: newPlanName,
              subscriptionStatus,
              subscriptionStartAt: startDate,
              subscriptionExpiresAt: expiryDate,
              nextPaymentDueAt: nextPaymentDueDate,
            },
            updateMaskFields: [
              'subscriptionPlanId',
              'subscriptionPlanName',
              'subscriptionStatus',
              'subscriptionStartAt',
              'subscriptionExpiresAt',
              'nextPaymentDueAt',
            ],
            serverTimestampFields: ['updatedAt'],
          },
          {
            docPath: `subscriptionHistory/${historyId}`,
            fields: historyFields,
            serverTimestampFields: ['createdAt'],
            mustNotExist: true,
          },
          {
            docPath: `platformNotifications/${notifId}`,
            fields: {
              title: clampText(`Subscription Updated: ${newPlanName}`, 140),
              message: clampText(
                `System Admin updated your subscription (${subscriptionStatus.toUpperCase()}). Active period: ${startDate.toISOString().slice(0, 10)} to ${expiryDate.toISOString().slice(0, 10)}. Next payment due: ${nextPaymentDueDate.toISOString().slice(0, 10)}. Note: ${reason}`,
                800
              ),
              targetTenantId: tenantId,
              severity: isRestricted ? 'warning' : 'info',
              createdBy: caller.uid,
            },
            serverTimestampFields: ['createdAt'],
            mustNotExist: true,
          },
          {
            docPath: `auditLogs/${auditId}`,
            fields: {
              tenantId,
              actorUid: caller.uid,
              actorEmail: adminEmail,
              actorName: adminDisplayName,
              action: 'ADMIN_SUBSCRIPTION_DATES_UPDATE',
              entityType: 'tenant',
              entityId: tenantId,
              summary: clampText(
                `Updated subscription dates (${newPlanName}, ${subscriptionStatus}, ${startDate.toISOString().slice(0, 10)} -> ${expiryDate.toISOString().slice(0, 10)}): ${reason}`,
                400
              ),
              previousValue: clampText(
                `${prevPlanName} (${prevStatus}) ${prevStartDate.toISOString().slice(0, 10)} -> ${prevExpiryDate.toISOString().slice(0, 10)}`,
                400
              ),
              newValue: clampText(
                `${newPlanName} (${subscriptionStatus}) ${startDate.toISOString().slice(0, 10)} -> ${expiryDate.toISOString().slice(0, 10)}`,
                400
              ),
            },
            serverTimestampFields: ['createdAt'],
            mustNotExist: true,
          },
        ],
        caller.token
      );

      res.json({
        success: true,
        tenantId,
        historyId,
        actionType,
        subscriptionStatus,
        subscriptionPlanId: newPlanId,
        subscriptionPlanName: newPlanName,
        startDateIso: startDate.toISOString(),
        expiryDateIso: expiryDate.toISOString(),
        nextPaymentDueDateIso: nextPaymentDueDate.toISOString(),
        durationDays,
        operationalAccessRestricted: isRestricted,
        authorizedBy: caller.adminVerificationSource,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({
          success: false,
          errorCode: err.errorCode,
          error: err.diagnosticMessage,
          diagnostics: err.diagnostics,
        });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus === 401 ? 401 : 403).json({
          success: false,
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore rejected subscription update on "${err.firestorePath}" (${err.firestoreDetail}).`,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to update subscription dates.';
      if (msg === 'UNAUTHENTICATED' || msg.startsWith('FIRESTORE_UNAUTHENTICATED')) {
        res.status(401).json({
          success: false,
          errorCode: 'UNAUTHENTICATED',
          error: 'Authentication required. Please sign in as System Admin.',
        });
        return;
      }
      if (msg.startsWith('FIRESTORE_PERMISSION_DENIED')) {
        res.status(403).json({
          success: false,
          errorCode: 'FIRESTORE_PERMISSION_DENIED',
          error: `Database security rules rejected the subscription update (${msg.replace('FIRESTORE_PERMISSION_DENIED: ', '')}).`,
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  app.post('/api/admin/subscriptions/review-payment', async (req: Request, res: Response) => {
    try {
      const caller = await requireSuperAdmin(req);
      const body = (req.body || {}) as Record<string, unknown>;

      const paymentId = clampText(body.paymentId, 128);
      if (!paymentId || !/^[a-zA-Z0-9_-]{1,128}$/.test(paymentId)) {
        res.status(400).json({ success: false, error: 'A valid payment ID is required.' });
        return;
      }
      const decision = clampText(body.decision, 20);
      if (decision !== 'approved' && decision !== 'rejected') {
        res.status(400).json({ success: false, error: 'Decision must be "approved" or "rejected".' });
        return;
      }
      const adminNotes = clampText(body.adminNotes, 400);

      const paymentDoc = await fetchFirestoreDocAsUser(`subscriptionPayments/${paymentId}`, caller.token);
      if (!paymentDoc) {
        res.status(404).json({ success: false, error: 'Subscription payment submission was not found.' });
        return;
      }
      if (String(paymentDoc.status || '') !== 'pending') {
        res.status(409).json({
          success: false,
          error: `Payment ${paymentId} has already been processed (current status: ${String(paymentDoc.status || 'unknown')}).`,
        });
        return;
      }

      const tenantId = clampText(paymentDoc.tenantId, 128);
      const tenantNameFallback = clampText(paymentDoc.tenantName, 120) || 'Shop';
      const paymentPlanId = clampText(paymentDoc.planId, 128);
      const paymentPlanName = clampText(paymentDoc.planName, 80) || 'Subscription Plan';
      const paymentRef = clampText(paymentDoc.transactionReference, 120);
      const paymentCurrency = clampText(paymentDoc.currency, 10) || 'TZS';
      const paymentAmount = typeof paymentDoc.amount === 'number' ? paymentDoc.amount : Number(paymentDoc.amount || 0);

      const adminDisplayName = clampText(caller.email || 'System Admin', 120) || 'System Admin';
      const adminEmail = clampText(caller.email, 200);
      const notifId = safeDocId('ntf');
      const auditId = safeDocId('aud');

      const writes: FirestoreBatchWriteSpec[] = [
        {
          docPath: `subscriptionPayments/${paymentId}`,
          fields: {
            status: decision,
            adminNotes,
            reviewedByUid: caller.uid,
          },
          updateMaskFields: ['status', 'adminNotes', 'reviewedByUid'],
          serverTimestampFields: ['updatedAt'],
        },
      ];

      let responseMeta: Record<string, unknown> = {
        success: true,
        paymentId,
        tenantId,
        decision,
        authorizedBy: caller.adminVerificationSource,
      };

      if (decision === 'approved') {
        const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
        if (!tenantDoc) {
          res.status(404).json({ success: false, error: 'Target shop record was not found.' });
          return;
        }

        const tenantName = clampText(tenantDoc.name, 120) || tenantNameFallback;
        const prevStatusRaw = clampText(tenantDoc.subscriptionStatus, 20);
        const prevStatus = VALID_SUBSCRIPTION_STATUSES.has(prevStatusRaw) ? prevStatusRaw : 'trial';
        const prevPlanId = clampText(tenantDoc.subscriptionPlanId, 128);
        const prevPlanName = clampText(tenantDoc.subscriptionPlanName, 80) || 'Trial';
        const prevStartDate = parseStoredTimestampOrNow(tenantDoc.subscriptionStartAt);
        const prevExpiryDate = parseStoredTimestampOrNow(tenantDoc.subscriptionExpiresAt);
        const prevNextDueRaw = tenantDoc.nextPaymentDueAt;
        const prevNextDueDate =
          typeof prevNextDueRaw === 'string' && prevNextDueRaw.trim()
            ? parseIsoDateStrict(prevNextDueRaw)
            : null;

        const now = new Date();
        const fallbackDaysRaw = Number(body.durationDays || 30);
        const fallbackDays = Number.isFinite(fallbackDaysRaw) && fallbackDaysRaw >= 1 && fallbackDaysRaw <= 3650
          ? Math.round(fallbackDaysRaw)
          : 30;
        const baseStart =
          prevStatus === 'active' && prevExpiryDate.getTime() > now.getTime()
            ? prevExpiryDate
            : now;

        const startDate = parseIsoDateStrict(body.customStartDateIso) || baseStart;
        const expiryDate =
          parseIsoDateStrict(body.customExpiryDateIso) ||
          new Date(startDate.getTime() + fallbackDays * 86_400_000);
        const nextDueDate = parseIsoDateStrict(body.customNextPaymentDueDateIso) || expiryDate;

        if (expiryDate.getTime() <= startDate.getTime()) {
          res.status(400).json({
            success: false,
            error: 'Subscription expiry date and time must be strictly after the start date and time.',
          });
          return;
        }

        const requestedStatus = clampText(body.customStatus, 20);
        const finalStatus = VALID_SUBSCRIPTION_STATUSES.has(requestedStatus) ? requestedStatus : 'active';
        const finalPlanId = clampText(body.customPlanId, 128) || paymentPlanId;
        const finalPlanName = clampText(body.customPlanName, 80) || paymentPlanName;
        const finalDurationDays = Math.max(
          1,
          Math.min(3650, Math.round((expiryDate.getTime() - startDate.getTime()) / 86_400_000))
        );

        const tenantFields: Record<string, unknown> = {
          subscriptionPlanId: finalPlanId,
          subscriptionPlanName: finalPlanName,
          subscriptionStatus: finalStatus,
          subscriptionStartAt: startDate,
          subscriptionExpiresAt: expiryDate,
          nextPaymentDueAt: nextDueDate,
        };
        const tenantMask = [
          'subscriptionPlanId',
          'subscriptionPlanName',
          'subscriptionStatus',
          'subscriptionStartAt',
          'subscriptionExpiresAt',
          'nextPaymentDueAt',
        ];
        const maxEmpNum = Number(body.planMaxEmployees || 0);
        if (Number.isInteger(maxEmpNum) && maxEmpNum >= 1 && maxEmpNum <= 10000) {
          tenantFields.maxStaffAccounts = maxEmpNum;
          tenantMask.push('maxStaffAccounts');
        }

        writes.push({
          docPath: `tenants/${tenantId}`,
          fields: tenantFields,
          updateMaskFields: tenantMask,
          serverTimestampFields: ['updatedAt'],
        });

        const historyId = safeDocId('subhist');
        const historyFields: Record<string, unknown> = {
          tenantId,
          tenantName,
          actionType: 'payment_approval',
          previousPlanId: prevPlanId,
          previousPlanName: prevPlanName,
          newPlanId: finalPlanId,
          newPlanName: finalPlanName,
          previousStatus: prevStatus,
          newStatus: finalStatus,
          previousStartAt: prevStartDate,
          previousExpiresAt: prevExpiryDate,
          newStartAt: startDate,
          newExpiresAt: expiryDate,
          newNextPaymentDueAt: nextDueDate,
          durationDays: finalDurationDays,
          paymentId,
          transactionReference: paymentRef,
          adminUid: caller.uid,
          adminEmail,
          adminName: adminDisplayName,
          reason: clampText(
            adminNotes || `Approved payment ${paymentRef} (${finalPlanName}, ${finalDurationDays} days)`,
            500
          ),
        };
        if (prevNextDueDate) {
          historyFields.previousNextPaymentDueAt = prevNextDueDate;
        }
        writes.push({
          docPath: `subscriptionHistory/${historyId}`,
          fields: historyFields,
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        });

        writes.push({
          docPath: `platformNotifications/${notifId}`,
          fields: {
            title: clampText(`Subscription Activated: ${finalPlanName}`, 140),
            message: clampText(
              `Your payment (${paymentRef}, ${paymentCurrency} ${paymentAmount.toLocaleString()}) was approved. Active from ${startDate.toISOString().slice(0, 10)} until ${expiryDate.toISOString().slice(0, 10)}. Next payment due: ${nextDueDate.toISOString().slice(0, 10)}.`,
              800
            ),
            targetTenantId: tenantId,
            severity: 'info',
            createdBy: caller.uid,
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        });

        writes.push({
          docPath: `auditLogs/${auditId}`,
          fields: {
            tenantId,
            actorUid: caller.uid,
            actorEmail: adminEmail,
            actorName: adminDisplayName,
            action: 'APPROVE_SUBSCRIPTION_PAYMENT',
            entityType: 'subscriptionPayment',
            entityId: paymentId,
            summary: clampText(
              `APPROVED payment ${paymentRef} for ${tenantName} (${finalPlanName}, ${startDate.toISOString().slice(0, 10)} -> ${expiryDate.toISOString().slice(0, 10)})`,
              400
            ),
            previousValue: clampText(
              `${prevPlanName} (${prevStatus}) -> ${prevExpiryDate.toISOString().slice(0, 10)}`,
              400
            ),
            newValue: clampText(
              `${finalPlanName} (${finalStatus}) ${startDate.toISOString().slice(0, 10)} -> ${expiryDate.toISOString().slice(0, 10)}`,
              400
            ),
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        });

        responseMeta = {
          ...responseMeta,
          historyId,
          subscriptionStatus: finalStatus,
          subscriptionPlanId: finalPlanId,
          subscriptionPlanName: finalPlanName,
          startDateIso: startDate.toISOString(),
          expiryDateIso: expiryDate.toISOString(),
          nextPaymentDueDateIso: nextDueDate.toISOString(),
          durationDays: finalDurationDays,
        };
      } else {
        writes.push({
          docPath: `platformNotifications/${notifId}`,
          fields: {
            title: 'Subscription Payment Needs Attention',
            message: clampText(
              `Your payment submission (${paymentRef}) was rejected by System Admin. Note: ${adminNotes || 'Please verify payment proof and resubmit.'}`,
              800
            ),
            targetTenantId: tenantId,
            severity: 'warning',
            createdBy: caller.uid,
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        });

        writes.push({
          docPath: `auditLogs/${auditId}`,
          fields: {
            tenantId,
            actorUid: caller.uid,
            actorEmail: adminEmail,
            actorName: adminDisplayName,
            action: 'REJECT_SUBSCRIPTION_PAYMENT',
            entityType: 'subscriptionPayment',
            entityId: paymentId,
            summary: clampText(`REJECTED payment ${paymentRef} for ${tenantNameFallback}`, 400),
          },
          serverTimestampFields: ['createdAt'],
          mustNotExist: true,
        });
      }

      await commitFirestoreBatchAsUser(writes, caller.token);
      res.json(responseMeta);
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({
          success: false,
          errorCode: err.errorCode,
          error: err.diagnosticMessage,
          diagnostics: err.diagnostics,
        });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus === 401 ? 401 : 403).json({
          success: false,
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore rejected payment review on "${err.firestorePath}" (${err.firestoreDetail}).`,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to review subscription payment.';
      if (msg === 'UNAUTHENTICATED' || msg.startsWith('FIRESTORE_UNAUTHENTICATED')) {
        res.status(401).json({
          success: false,
          errorCode: 'UNAUTHENTICATED',
          error: 'Authentication required. Please sign in as System Admin.',
        });
        return;
      }
      if (msg.startsWith('FIRESTORE_PERMISSION_DENIED')) {
        res.status(403).json({
          success: false,
          errorCode: 'FIRESTORE_PERMISSION_DENIED',
          error: `Database security rules rejected the payment review (${msg.replace('FIRESTORE_PERMISSION_DENIED: ', '')}).`,
        });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // =========================================================
  // PHARMACY-ONLY BACKEND ROUTES: OFFICE POS PASSWORD & ADMIN OVERSIGHT
  // =========================================================

  function hashOfficePosPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt:${salt}:${derived}`;
  }

  function verifyOfficePosPasswordHash(password: string, stored: string): boolean {
    const parts = stored.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, hexHash] = parts;
    if (!salt || !hexHash) return false;
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  // Configure, rotate, or revoke Pharmacy Office Access Password (Owner / System Admin ONLY)
  app.post('/api/pharmacy/office-pos/configure', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, error: 'Verified account required.' });
        return;
      }

      const { tenantId, enabled, password } = req.body as {
        tenantId?: unknown;
        enabled?: unknown;
        password?: unknown;
      };

      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, error: 'Invalid tenant identifier.' });
        return;
      }

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenant) {
        res.status(404).json({ success: false, error: 'Pharmacy tenant not found.' });
        return;
      }
      if (tenant.businessType !== 'pharmacy') {
        res.status(400).json({ success: false, error: 'Office POS access password is available exclusively for Pharmacy workspaces.' });
        return;
      }
      const isAdminCaller = await isCallerDatabaseAdmin(caller);
      if (tenant.ownerId !== caller.uid && !isAdminCaller) {
        res.status(403).json({ success: false, error: 'Only the Pharmacy Shop Owner or System Admin can configure the Office Access Password.' });
        return;
      }

      const enableFlag = Boolean(enabled);
      const nowIso = new Date().toISOString();

      if (enableFlag) {
        const cleanPass = typeof password === 'string' ? password.trim() : '';
        if (cleanPass.length < 6 || cleanPass.length > 64) {
          res.status(400).json({ success: false, error: 'Office Access Password must be between 6 and 64 characters.' });
          return;
        }
        const hashed = hashOfficePosPassword(cleanPass);
        const encrypted = encryptSecret(hashed);
        await commitFirestoreDocAsUser(
          `tenants/${tenantId}/smsSecrets/office_pos`,
          {
            provider: 'pharmacy_office_pos',
            ciphertext: encrypted.ciphertext,
            iv: encrypted.iv,
            tag: encrypted.tag,
            updatedBy: caller.uid,
          },
          ['updatedAt'],
          caller.token
        );
      } else {
        // Revoke by overwriting secret with a random unmatchable value so any prior password immediately fails
        const revoked = encryptSecret(`revoked:${crypto.randomBytes(24).toString('hex')}`);
        await commitFirestoreDocAsUser(
          `tenants/${tenantId}/smsSecrets/office_pos`,
          {
            provider: 'pharmacy_office_pos',
            ciphertext: revoked.ciphertext,
            iv: revoked.iv,
            tag: revoked.tag,
            updatedBy: caller.uid,
          },
          ['updatedAt'],
          caller.token
        );
      }

      const existingSettings = (await fetchFirestoreDocAsUser(`tenants/${tenantId}/settings/default`, caller.token)) || {};
      const mergedSettings: Record<string, unknown> = {
        tenantId,
        whatsappProvider: String(existingSettings.whatsappProvider || 'wa_me_direct'),
        whatsappPhoneNumberId: String(existingSettings.whatsappPhoneNumberId || ''),
        whatsappBusinessAccountId: String(existingSettings.whatsappBusinessAccountId || ''),
        senderDisplayName: String(existingSettings.senderDisplayName || ''),
        receiptFooter: String(existingSettings.receiptFooter || 'Thank you for choosing our pharmacy!'),
        defaultTaxRate: Number(existingSettings.defaultTaxRate) || 0,
        followUpDays: Number.isInteger(existingSettings.followUpDays) ? existingSettings.followUpDays : 14,
        ...(typeof existingSettings.showOutOfStock === 'boolean' ? { showOutOfStock: existingSettings.showOutOfStock } : {}),
        ...(Array.isArray(existingSettings.hiddenExpenseCategories) ? { hiddenExpenseCategories: existingSettings.hiddenExpenseCategories } : {}),
        ...(Array.isArray(existingSettings.savingsAccounts) && existingSettings.savingsAccounts.length === 3 ? { savingsAccounts: existingSettings.savingsAccounts } : {}),
        ...(existingSettings.pharmacyApprovalSettings ? { pharmacyApprovalSettings: existingSettings.pharmacyApprovalSettings } : {}),
        ...(Array.isArray(existingSettings.pharmacyCustomRoles) ? { pharmacyCustomRoles: existingSettings.pharmacyCustomRoles } : {}),
        pharmacyOfficePosEnabled: enableFlag,
        pharmacyOfficePosUpdatedAt: nowIso,
      };
      await commitFirestoreDocAsUser(`tenants/${tenantId}/settings/default`, mergedSettings, ['updatedAt'], caller.token);

      const auditId = `aud_opos_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      await commitFirestoreDocAsUser(
        `tenants/${tenantId}/auditLogs/${auditId}`,
        {
          tenantId,
          actorUid: caller.uid,
          actorEmail: (caller.email || '').slice(0, 200),
          actorName: (caller.email || 'Owner').slice(0, 120),
          action: enableFlag ? 'PHARMACY_OFFICE_POS_ENABLED' : 'PHARMACY_OFFICE_POS_REVOKED',
          entityType: 'settings',
          entityId: 'office_pos',
          summary: enableFlag
            ? 'Configured/rotated Pharmacy Office POS shared access password'
            : 'Revoked Pharmacy Office POS shared access password',
        },
        ['createdAt'],
        caller.token
      ).catch(() => {});

      res.json({
        success: true,
        enabled: enableFlag,
        updatedAt: nowIso,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update Office POS settings.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ success: false, error: 'Insufficient permissions.' });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // Verify Pharmacy Office Access Password (Restricted POS UI unlock ONLY — never grants admin/financial privileges!)
  app.post('/api/pharmacy/office-pos/verify', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, error: 'Verified account required.' });
        return;
      }

      const { tenantId, password } = req.body as { tenantId?: unknown; password?: unknown };
      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, error: 'Invalid tenant identifier.' });
        return;
      }
      const cleanPass = typeof password === 'string' ? password.trim() : '';
      if (!cleanPass || cleanPass.length > 64) {
        res.status(400).json({ success: false, error: 'Enter the Office Access Password.' });
        return;
      }

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenant || tenant.businessType !== 'pharmacy') {
        res.status(403).json({ success: false, error: 'Restricted to authorized Pharmacy workspaces.' });
        return;
      }

      const settingsDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}/settings/default`, caller.token);
      if (!settingsDoc || settingsDoc.pharmacyOfficePosEnabled !== true) {
        res.status(403).json({ success: false, error: 'Office POS shared access is currently disabled by the Pharmacy Owner.' });
        return;
      }

      const secretDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}/smsSecrets/office_pos`, caller.token);
      if (!secretDoc) {
        res.status(403).json({ success: false, error: 'Office POS password has not been configured.' });
        return;
      }

      const storedHash = decryptSecret(secretDoc);
      const valid = verifyOfficePosPasswordHash(cleanPass, storedHash);
      if (!valid) {
        res.status(401).json({ success: false, verified: false, error: 'Incorrect Office Access Password.' });
        return;
      }

      res.json({
        success: true,
        verified: true,
        mode: 'restricted_pharmacy_pos',
        privileges: {
          canViewProfit: false,
          canViewPurchaseCosts: false,
          canApproveSales: false,
          requiresEmployeeIdentification: true,
        },
        unlockedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify Office POS password.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ success: false, error: 'Not authorized for this Pharmacy.' });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // System Admin ONLY: Consolidated Pharmacy Oversight API (read-only across Pharmacy tenants)
  app.get('/api/admin/pharmacy-overview', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      const isAdminCaller = await isCallerDatabaseAdmin(caller);
      if (!isAdminCaller) {
        res.status(403).json({ success: false, error: 'System Admin privileges required.' });
        return;
      }
      const listCol = async (colPath: string, pageSize = 200): Promise<Array<Record<string, unknown>>> =>
        fetchFirestoreCollectionAsUser(colPath, caller.token, pageSize).catch(() => []);

      const allTenants = await listCol('tenants', 200);
      const pharmacies = allTenants.filter((t) => t.businessType === 'pharmacy');
      const filterTenantId = typeof req.query.tenantId === 'string' && VALID_ID_REGEX.test(req.query.tenantId)
        ? req.query.tenantId
        : '';

      const targetPharmacies = filterTenantId
        ? pharmacies.filter((p) => p.id === filterTenantId)
        : pharmacies;

      const perPharmacy = await Promise.all(
        targetPharmacies.map(async (p) => {
          const tid = String(p.id);
          const [emps, sls, fins, exps, comms, smsCfg] = await Promise.all([
            listCol(`tenants/${tid}/employees`, 100),
            listCol(`tenants/${tid}/sales`, 300),
            listCol(`tenants/${tid}/saleFinancials`, 300),
            listCol(`tenants/${tid}/expenses`, 300),
            listCol(`tenants/${tid}/communications`, 200),
            fetchFirestoreDocAsUser(`tenants/${tid}/smsConfig/default`, caller.token).catch(() => null),
          ]);

          const finBySale: Record<string, Record<string, unknown>> = {};
          for (const f of fins) finBySale[String(f.saleId || f.id)] = f;

          let confirmedRevenue = 0;
          let totalCogs = 0;
          let confirmedCount = 0;
          let pendingCount = 0;
          let rejectedCount = 0;
          let pendingValue = 0;

          for (const s of sls) {
            const st = String(s.status || '');
            const ap = String(s.approvalStatus || '');
            if (ap === 'rejected') {
              rejectedCount += 1;
              continue;
            }
            if (st === 'cancelled' || ap === 'cancelled') continue;
            if (ap === 'pending_approval') {
              pendingCount += 1;
              pendingValue += Math.max(0, Number(s.totalAmount) || 0);
              continue;
            }
            confirmedCount += 1;
            const gross = Math.max(0, Number(s.totalAmount) || 0);
            const refund = Math.min(gross, Math.max(0, Number(s.refundAmount) || 0));
            const net = Math.max(0, gross - refund);
            const ratio = gross > 0 ? net / gross : 0;
            const f = finBySale[String(s.id)];
            const cogs = f ? Math.max(0, (Number(f.totalCost) || 0) * ratio) : Math.max(0, (Number(s.costOfGoods) || 0) * ratio);
            confirmedRevenue += net;
            totalCogs += cogs;
          }

          let totalExpenses = 0;
          for (const e of exps) {
            if (String(e.status || '') !== 'voided') {
              totalExpenses += Math.max(0, Number(e.amount) || 0);
            }
          }

          const grossProfit = confirmedRevenue - totalCogs;
          const netProfit = grossProfit - totalExpenses;
          const profitMarginPct = confirmedRevenue > 0 ? (netProfit / confirmedRevenue) * 100 : 0;

          const smsLogs = comms.filter((c) => c.channel === 'sms');
          const smsFailed = smsLogs.filter((c) => c.status === 'failed' || c.status === 'rejected').length;

          return {
            tenantId: tid,
            name: String(p.name || ''),
            ownerName: String(p.ownerName || ''),
            ownerEmail: String(p.ownerEmail || p.email || ''),
            currency: String(p.currency || 'TZS'),
            subscriptionStatus: String(p.subscriptionStatus || 'trial'),
            employeeCount: emps.length,
            activeEmployees: emps.filter((e) => e.isActive === true).length,
            employees: emps.map((e) => ({
              id: String(e.id),
              fullName: String(e.fullName || ''),
              email: String(e.email || ''),
              role: String(e.customRoleName || e.role || ''),
              isActive: Boolean(e.isActive),
              autoApproveSales: Boolean(e.autoApproveSales),
            })),
            confirmedSalesCount: confirmedCount,
            pendingApprovalsCount: pendingCount,
            pendingApprovalsValue: pendingValue,
            rejectedSalesCount: rejectedCount,
            confirmedRevenue,
            totalCogs,
            grossProfit,
            totalExpenses,
            netProfit,
            profitMarginPct,
            smsSentCount: smsLogs.length,
            smsFailedCount: smsFailed,
            smsConfigured: Boolean(smsCfg?.hasToken || smsCfg?.usePlatformService),
            smsBalance: String(smsCfg?.lastBalance || ''),
          };
        })
      );

      const consolidated = perPharmacy.reduce(
        (acc, row) => ({
          pharmacyCount: acc.pharmacyCount + 1,
          totalEmployees: acc.totalEmployees + row.employeeCount,
          confirmedSalesCount: acc.confirmedSalesCount + row.confirmedSalesCount,
          pendingApprovalsCount: acc.pendingApprovalsCount + row.pendingApprovalsCount,
          rejectedSalesCount: acc.rejectedSalesCount + row.rejectedSalesCount,
          confirmedRevenue: acc.confirmedRevenue + row.confirmedRevenue,
          totalCogs: acc.totalCogs + row.totalCogs,
          grossProfit: acc.grossProfit + row.grossProfit,
          totalExpenses: acc.totalExpenses + row.totalExpenses,
          netProfit: acc.netProfit + row.netProfit,
          smsSentCount: acc.smsSentCount + row.smsSentCount,
          smsFailedCount: acc.smsFailedCount + row.smsFailedCount,
        }),
        {
          pharmacyCount: 0,
          totalEmployees: 0,
          confirmedSalesCount: 0,
          pendingApprovalsCount: 0,
          rejectedSalesCount: 0,
          confirmedRevenue: 0,
          totalCogs: 0,
          grossProfit: 0,
          totalExpenses: 0,
          netProfit: 0,
          smsSentCount: 0,
          smsFailedCount: 0,
        }
      );

      res.json({
        success: true,
        consolidated: {
          ...consolidated,
          profitMarginPct:
            consolidated.confirmedRevenue > 0
              ? (consolidated.netProfit / consolidated.confirmedRevenue) * 100
              : 0,
        },
        pharmacies: perPharmacy,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Pharmacy oversight report.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // =========================================================
  // SUPPLEMENT SHOP MODULE ENHANCEMENTS — BACKEND ENDPOINTS
  // Strictly scoped to Supplement Shops (supplement_shop / fertility_care).
  // Never interferes with Pharmacy Module or other business types.
  // =========================================================

  const isSupplementShopBusinessType = (bt: unknown): boolean => {
    const clean = String(bt || '').trim().toLowerCase();
    return clean === 'supplement_shop' || clean === 'fertility_care';
  };

  // System Admin ONLY: Consolidated & Per-Shop Supplement Capital & Profit Summary
  app.get('/api/admin/supplement-capital-summary', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      const isAdminCaller = await isCallerDatabaseAdmin(caller);
      if (!isAdminCaller) {
        res.status(403).json({ success: false, error: 'System Admin privileges required.' });
        return;
      }

      const listCol = async (colPath: string, pageSize = 300): Promise<Array<Record<string, unknown>>> =>
        fetchFirestoreCollectionAsUser(colPath, caller.token, pageSize).catch(() => []);

      const allTenants = await listCol('tenants', 200);
      const supplementShops = allTenants.filter((t) => isSupplementShopBusinessType(t.businessType));
      const filterTenantId =
        typeof req.query.tenantId === 'string' && VALID_ID_REGEX.test(req.query.tenantId)
          ? req.query.tenantId
          : '';
      const fromDate =
        typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)
          ? req.query.from
          : '';
      const toDate =
        typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)
          ? req.query.to
          : '';

      const targetShops = filterTenantId
        ? supplementShops.filter((s) => s.id === filterTenantId)
        : supplementShops;

      const perShop = await Promise.all(
        targetShops.map(async (shop) => {
          const tid = String(shop.id);
          const [salesDocs, finDocs, expDocs, prodDocs, prodCostDocs] = await Promise.all([
            listCol(`tenants/${tid}/sales`, 500),
            listCol(`tenants/${tid}/saleFinancials`, 500),
            listCol(`tenants/${tid}/expenses`, 400),
            listCol(`tenants/${tid}/products`, 400),
            listCol(`tenants/${tid}/productCosts`, 400),
          ]);

          const finBySale: Record<string, Record<string, unknown>> = {};
          for (const f of finDocs) finBySale[String(f.saleId || f.id)] = f;
          const costByProd: Record<string, number> = {};
          for (const pc of prodCostDocs) {
            const bp = Number(pc.buyingPrice) || 0;
            if (bp > 0) costByProd[String(pc.productId || pc.id)] = bp;
          }
          const prodPurchaseByProd: Record<string, number> = {};
          for (const p of prodDocs) {
            const pp = Number(p.purchasePrice) || 0;
            if (pp > 0) prodPurchaseByProd[String(p.id)] = pp;
          }

          let activeSalesCount = 0;
          let totalSalesRevenue = 0;
          let totalBuyingCostsCapital = 0;
          let totalDirectCosts = 0;
          let verifiedCostSalesCount = 0;
          let missingCostSalesCount = 0;
          let missingCostRevenue = 0;

          const seenIds = new Set<string>();
          for (const s of salesDocs) {
            const sid = String(s.id || '');
            if (!sid || seenIds.has(sid)) continue;
            seenIds.add(sid);

            const saleDate = String(s.saleDate || '').slice(0, 10);
            if (fromDate && saleDate < fromDate) continue;
            if (toDate && saleDate > toDate) continue;

            const st = String(s.status || '');
            const ap = String(s.approvalStatus || '');
            if (st === 'cancelled' || ap === 'rejected' || ap === 'cancelled') continue;

            activeSalesCount += 1;
            const gross = Math.max(0, Number(s.totalAmount) || 0);
            const refund = Math.min(gross, Math.max(0, Number(s.refundAmount) || 0));
            const effectiveRev = Math.max(0, gross - refund);
            const ratio = gross > 0 ? effectiveRev / gross : 1;

            const fin = finBySale[sid];
            const items = Array.isArray(s.items) ? (s.items as Array<Record<string, unknown>>) : [];
            const finItems = Array.isArray(fin?.itemCosts)
              ? (fin.itemCosts as Array<Record<string, unknown>>)
              : [];
            const finItemMap = new Map<string, Record<string, unknown>>();
            for (const fi of finItems) {
              if (fi.productId) finItemMap.set(String(fi.productId), fi);
            }

            let rawCost = 0;
            let missingItems = 0;
            const explicitEdit = Boolean(fin?.lastCostEditedAtIso || fin?.costStatus === 'complete');

            if (items.length === 0) {
              const finTot = Math.max(0, Number(fin?.totalCost) || 0);
              const cogTot = Math.max(0, Number(s.costOfGoods) || 0);
              if (finTot > 0 || explicitEdit) {
                rawCost = finTot;
              } else if (cogTot > 0) {
                rawCost = cogTot;
              } else if (gross > 0) {
                missingItems = 1;
              }
            } else {
              for (let idx = 0; idx < items.length; idx += 1) {
                const it = items[idx];
                const pid = String(it.productId || '');
                const qty = Math.max(0, Number(it.qty) || 0);
                const fe = finItemMap.get(pid) || finItems[idx];
                const feUnit = Math.max(0, Number(fe?.unitCost) || 0);
                const feTot = Math.max(0, Number(fe?.totalCost) || 0);

                if (fe && (feUnit > 0 || feTot > 0)) {
                  rawCost += feTot > 0 ? feTot : feUnit * qty;
                } else if (fe && explicitEdit && fe.costMissing === false) {
                  rawCost += 0;
                } else if (costByProd[pid] > 0) {
                  rawCost += costByProd[pid] * qty;
                } else if (prodPurchaseByProd[pid] > 0) {
                  rawCost += prodPurchaseByProd[pid] * qty;
                } else if (Number(it.costPrice) > 0) {
                  rawCost += Number(it.costPrice) * qty;
                } else if (qty > 0) {
                  missingItems += 1;
                }
              }
              if (missingItems === items.length) {
                const finTot = Math.max(0, Number(fin?.totalCost) || 0);
                const cogTot = Math.max(0, Number(s.costOfGoods) || 0);
                if (finTot > 0) {
                  rawCost = finTot;
                  missingItems = 0;
                } else if (cogTot > 0) {
                  rawCost = cogTot;
                  missingItems = 0;
                }
              }
            }

            const adjustedCost = Math.round(rawCost * ratio * 100) / 100;
            const adjustedDirect =
              Math.round(Math.max(0, Number(fin?.directCost ?? s.directCost ?? 0)) * ratio * 100) / 100;

            totalSalesRevenue += effectiveRev;
            totalBuyingCostsCapital += adjustedCost;
            totalDirectCosts += adjustedDirect;

            if (missingItems > 0 && gross > 0) {
              missingCostSalesCount += 1;
              missingCostRevenue += effectiveRev;
            } else {
              verifiedCostSalesCount += 1;
            }
          }

          let operatingExpenses = 0;
          for (const e of expDocs) {
            if (String(e.status || '') === 'voided') continue;
            const ed = String(e.expenseDate || '').slice(0, 10);
            if (fromDate && ed < fromDate) continue;
            if (toDate && ed > toDate) continue;
            operatingExpenses += Math.max(0, Number(e.amount) || 0);
          }

          const grossProfit = Math.round((totalSalesRevenue - totalBuyingCostsCapital - totalDirectCosts) * 100) / 100;
          const netProfit = Math.round((grossProfit - operatingExpenses) * 100) / 100;
          const profitMarginPct =
            totalSalesRevenue > 0 ? Math.round((netProfit / totalSalesRevenue) * 10000) / 100 : 0;

          return {
            tenantId: tid,
            name: String(shop.name || ''),
            businessType: String(shop.businessType || 'supplement_shop'),
            ownerName: String(shop.ownerName || ''),
            currency: String(shop.currency || 'TZS'),
            subscriptionStatus: String(shop.subscriptionStatus || 'trial'),
            activeSalesCount,
            totalSalesRevenue: Math.round(totalSalesRevenue * 100) / 100,
            totalBuyingCostsCapital: Math.round(totalBuyingCostsCapital * 100) / 100,
            totalDirectCosts: Math.round(totalDirectCosts * 100) / 100,
            grossProfit,
            operatingExpenses: Math.round(operatingExpenses * 100) / 100,
            netProfit,
            profitMarginPct,
            verifiedCostSalesCount,
            missingCostSalesCount,
            missingCostRevenue: Math.round(missingCostRevenue * 100) / 100,
          };
        })
      );

      const consolidated = perShop.reduce(
        (acc, r) => ({
          shopCount: acc.shopCount + 1,
          activeSalesCount: acc.activeSalesCount + r.activeSalesCount,
          totalSalesRevenue: acc.totalSalesRevenue + r.totalSalesRevenue,
          totalBuyingCostsCapital: acc.totalBuyingCostsCapital + r.totalBuyingCostsCapital,
          totalDirectCosts: acc.totalDirectCosts + r.totalDirectCosts,
          grossProfit: acc.grossProfit + r.grossProfit,
          operatingExpenses: acc.operatingExpenses + r.operatingExpenses,
          netProfit: acc.netProfit + r.netProfit,
          verifiedCostSalesCount: acc.verifiedCostSalesCount + r.verifiedCostSalesCount,
          missingCostSalesCount: acc.missingCostSalesCount + r.missingCostSalesCount,
          missingCostRevenue: acc.missingCostRevenue + r.missingCostRevenue,
        }),
        {
          shopCount: 0,
          activeSalesCount: 0,
          totalSalesRevenue: 0,
          totalBuyingCostsCapital: 0,
          totalDirectCosts: 0,
          grossProfit: 0,
          operatingExpenses: 0,
          netProfit: 0,
          verifiedCostSalesCount: 0,
          missingCostSalesCount: 0,
          missingCostRevenue: 0,
        }
      );

      res.json({
        success: true,
        periodFrom: fromDate,
        periodTo: toDate,
        consolidated: {
          ...consolidated,
          profitMarginPct:
            consolidated.totalSalesRevenue > 0
              ? Math.round((consolidated.netProfit / consolidated.totalSalesRevenue) * 10000) / 100
              : 0,
        },
        shops: perShop,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Supplement Shop capital summary.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, error: msg });
    }
  });

  // Supplement Shop Mode A Automatic Dosage Reminder Dispatch (reuses existing NextSMS integration)
  app.post('/api/dosage/auto-dispatch', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_NOT_VERIFIED', error: 'Verified account required.' });
        return;
      }

      const { tenantId, items } = req.body as {
        tenantId?: unknown;
        items?: Array<{
          dosageId?: unknown;
          eventKey?: unknown;
          phone?: unknown;
          messageBody?: unknown;
          consentGiven?: unknown;
          scheduleApproved?: unknown;
        }>;
      };

      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_TENANT', error: 'Invalid shop identifier.' });
        return;
      }
      if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
        res.status(400).json({
          success: false,
          errorCode: 'INVALID_ITEMS',
          error: 'Provide between 1 and 50 due reminders per automatic dispatch batch.',
        });
        return;
      }

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenant || !isSupplementShopBusinessType(tenant.businessType)) {
        res.status(403).json({
          success: false,
          errorCode: 'NOT_SUPPLEMENT_SHOP',
          error: 'Automatic dosage reminder dispatch is restricted exclusively to Supplement Shops.',
        });
        return;
      }

      if (!(await isTenantSubscriptionActive(tenant, caller))) {
        res.status(402).json({
          success: false,
          errorCode: 'SUBSCRIPTION_EXPIRED',
          error: 'Shop subscription is expired or suspended.',
        });
        return;
      }

      const isAdminCaller = await isCallerDatabaseAdmin(caller);
      if (tenant.ownerId !== caller.uid && !isAdminCaller) {
        const empDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}/employees/${caller.uid}`, caller.token).catch(() => null);
        const allowed = Boolean(
          empDoc?.isActive === true &&
            (empDoc?.canManageFollowUps === true || empDoc?.canManageCustomers === true)
        );
        if (!allowed) {
          res.status(403).json({
            success: false,
            errorCode: 'FORBIDDEN',
            error: 'Not authorized to dispatch patient dosage reminders for this shop.',
          });
          return;
        }
      }

      const settingsDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}/settings/default`, caller.token).catch(() => null);
      if (settingsDoc?.dosageReminderMode !== 'automatic') {
        res.status(409).json({
          success: false,
          errorCode: 'MODE_ADMIN_APPROVAL_ACTIVE',
          error: 'Automatic sending is disabled (Mode B: Admin Approval Queue is active).',
        });
        return;
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      if (!creds.config.sendingEnabled) {
        res.status(400).json({
          success: false,
          errorCode: 'SMS_DISABLED',
          error: 'NextSMS sending is disabled in My SMS API Settings. Enable sending first.',
        });
        return;
      }

      const results: Array<{
        dosageId: string;
        eventKey: string;
        sent: boolean;
        duplicatePrevented?: boolean;
        messageId?: string;
        error?: string;
        skippedReason?: string;
      }> = [];

      let sentCount = 0;
      let skippedCount = 0;
      let failedCount = 0;

      for (const item of items) {
        const dosageId = typeof item.dosageId === 'string' ? item.dosageId.trim() : '';
        const eventKey = typeof item.eventKey === 'string' ? item.eventKey.trim() : '';
        if (!dosageId || !eventKey) {
          skippedCount += 1;
          results.push({ dosageId, eventKey, sent: false, skippedReason: 'Missing dosageId or eventKey.' });
          continue;
        }
        if (item.consentGiven !== true) {
          skippedCount += 1;
          results.push({ dosageId, eventKey, sent: false, skippedReason: 'Patient consent not active.' });
          continue;
        }
        if (item.scheduleApproved !== true) {
          skippedCount += 1;
          results.push({ dosageId, eventKey, sent: false, skippedReason: 'Schedule not approved by authorized staff.' });
          continue;
        }

        const normPhone = typeof item.phone === 'string' ? normalizeTzPhone(item.phone) : null;
        const text = typeof item.messageBody === 'string' ? item.messageBody.trim().slice(0, 1200) : '';
        if (!normPhone || !text) {
          failedCount += 1;
          results.push({ dosageId, eventKey, sent: false, error: 'Invalid phone number or empty message.' });
          continue;
        }

        const idemKey = `dosage_auto:${tenantId}:${dosageId}:${eventKey}`;
        const cached = getIdempotentSmsResponse(idemKey);
        if (cached && cached.body && cached.body.success === true) {
          skippedCount += 1;
          results.push({
            dosageId,
            eventKey,
            sent: true,
            duplicatePrevented: true,
            messageId: typeof cached.body.messageId === 'string' ? cached.body.messageId : undefined,
          });
          continue;
        }

        const sendRes = await callNextSmsSendSingle(creds.token, creds.senderId, normPhone, text, idemKey);
        if (sendRes.ok) {
          sentCount += 1;
          setIdempotentSmsResponse(idemKey, 200, {
            success: true,
            messageId: sendRes.messageId || '',
          });
          results.push({
            dosageId,
            eventKey,
            sent: true,
            messageId: sendRes.messageId || undefined,
          });
        } else {
          failedCount += 1;
          results.push({
            dosageId,
            eventKey,
            sent: false,
            error: sendRes.error || 'NextSMS delivery failed.',
          });
        }
      }

      res.json({
        success: sentCount > 0 || (failedCount === 0 && skippedCount > 0),
        sentCount,
        skippedCount,
        failedCount,
        senderId: creds.senderId,
        results,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Automatic dosage dispatch failed.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ success: false, errorCode: 'FORBIDDEN', error: 'Not authorized to send SMS for this shop.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'AUTO_DISPATCH_ERROR', error: msg });
    }
  });

  // =========================================================
  // MULTI-SHOP OWNER OPERATIONS & COMBINED SUBSCRIPTION BILLING
  // =========================================================

  const makeMultiShopId = (prefix: string): string =>
    `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

  const clampServerStr = (val: unknown, max: number): string =>
    typeof val === 'string' ? val.trim().slice(0, max) : '';

  const isTenantExpiredServer = (tenantDoc: Record<string, unknown>): boolean => {
    const status = typeof tenantDoc.subscriptionStatus === 'string' ? tenantDoc.subscriptionStatus : '';
    if (status === 'expired' || status === 'suspended') return true;
    const rawExp = tenantDoc.subscriptionExpiresAt;
    if (typeof rawExp === 'string' && rawExp) {
      const ms = Date.parse(rawExp);
      if (Number.isFinite(ms) && ms <= Date.now()) return true;
    }
    return false;
  };

  // 1. Explicit, Authorized, Audited Cross-Shop Stock Transfer (Owner / Super Admin)
  app.post('/api/owner/stock-transfer', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_UNVERIFIED', error: 'Verify your email before transferring stock.' });
        return;
      }

      const body = (req.body ?? {}) as {
        sourceTenantId?: string;
        destinationTenantId?: string;
        productId?: string;
        quantity?: number;
        notes?: string;
      };

      const sourceTenantId = clampServerStr(body.sourceTenantId, 128);
      const destinationTenantId = clampServerStr(body.destinationTenantId, 128);
      const productId = clampServerStr(body.productId, 128);
      const quantity = Number(body.quantity);
      const notes = clampServerStr(body.notes, 450);

      if (!VALID_ID_REGEX.test(sourceTenantId) || !VALID_ID_REGEX.test(destinationTenantId) || !VALID_ID_REGEX.test(productId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PARAMS', error: 'Valid source shop, destination shop, and product ID are required.' });
        return;
      }
      if (sourceTenantId === destinationTenantId) {
        res.status(400).json({ success: false, errorCode: 'SAME_SHOP', error: 'Source and destination shops must be different.' });
        return;
      }
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
        res.status(400).json({ success: false, errorCode: 'INVALID_QUANTITY', error: 'Transfer quantity must be greater than zero.' });
        return;
      }

      const adminDiag = await evaluateSuperAdminCaller(caller);
      const isAdminCaller = adminDiag.isSystemAdmin;

      const [sourceTenant, destTenant] = await Promise.all([
        fetchFirestoreDocAsUser(`tenants/${sourceTenantId}`, caller.token),
        fetchFirestoreDocAsUser(`tenants/${destinationTenantId}`, caller.token),
      ]);

      if (!sourceTenant || !destTenant) {
        res.status(404).json({ success: false, errorCode: 'SHOP_NOT_FOUND', error: 'One or both shops could not be found or accessed.' });
        return;
      }

      if (!isAdminCaller && (sourceTenant.ownerId !== caller.uid || destTenant.ownerId !== caller.uid)) {
        res.status(403).json({
          success: false,
          errorCode: 'OWNERSHIP_REQUIRED',
          error: 'Only the verified owner of both source and destination shops can transfer stock between them.',
        });
        return;
      }

      const srcStatus = typeof sourceTenant.shopStatus === 'string' ? sourceTenant.shopStatus : 'active';
      const dstStatus = typeof destTenant.shopStatus === 'string' ? destTenant.shopStatus : 'active';
      if (srcStatus === 'archived' || dstStatus === 'archived') {
        res.status(400).json({ success: false, errorCode: 'SHOP_ARCHIVED', error: 'Cannot transfer stock to or from an archived shop.' });
        return;
      }
      if (!isAdminCaller && (isTenantExpiredServer(sourceTenant) || isTenantExpiredServer(destTenant))) {
        res.status(403).json({
          success: false,
          errorCode: 'SUBSCRIPTION_EXPIRED',
          error: 'Both shops must have an active subscription to complete a cross-shop stock transfer.',
        });
        return;
      }

      const sourceProduct = await fetchFirestoreDocAsUser(`tenants/${sourceTenantId}/products/${productId}`, caller.token);
      if (!sourceProduct) {
        res.status(404).json({ success: false, errorCode: 'PRODUCT_NOT_FOUND', error: 'Source product not found.' });
        return;
      }

      const currentSourceStock = Number(sourceProduct.stockQuantity ?? 0);
      if (!Number.isFinite(currentSourceStock) || currentSourceStock < quantity) {
        res.status(400).json({
          success: false,
          errorCode: 'INSUFFICIENT_STOCK',
          error: `Insufficient stock in ${String(sourceTenant.name || sourceTenantId)}. Available: ${currentSourceStock}, requested: ${quantity}.`,
        });
        return;
      }

      const destProducts = await fetchFirestoreCollectionAsUser(`tenants/${destinationTenantId}/products`, caller.token, 500);
      const srcSku = String(sourceProduct.sku || '').trim().toLowerCase();
      const srcName = String(sourceProduct.name || '').trim().toLowerCase();
      const matchedDestProduct =
        destProducts.find((p) => srcSku && String(p.sku || '').trim().toLowerCase() === srcSku) ||
        destProducts.find((p) => srcName && String(p.name || '').trim().toLowerCase() === srcName) ||
        null;

      const sourceCostDoc = await fetchFirestoreDocAsUser(`tenants/${sourceTenantId}/productCosts/${productId}`, caller.token).catch(() => null);
      const unitBuyingCost = Number(sourceCostDoc?.buyingPrice ?? sourceProduct.purchasePrice ?? 0) || 0;

      const sourceRemainingStock = Math.max(0, Number((currentSourceStock - quantity).toFixed(4)));
      const transferNumber = `TRF-${Date.now().toString(36).toUpperCase().slice(-6)}`;
      const sourceTransferId = makeMultiShopId('trf');
      const destinationTransferId = makeMultiShopId('trf');
      const srcMoveId = makeMultiShopId('mov');
      const dstMoveId = makeMultiShopId('mov');
      const nowIso = new Date().toISOString();
      const actorName = clampServerStr(caller.email.split('@')[0] || 'Shop Owner', 120) || 'Shop Owner';
      const sourceShopLabel = clampServerStr(
        `${String(sourceTenant.name || sourceTenantId)}${sourceTenant.region ? ` (${String(sourceTenant.region)})` : ''}`,
        140
      );
      const destShopLabel = clampServerStr(
        `${String(destTenant.name || destinationTenantId)}${destTenant.region ? ` (${String(destTenant.region)})` : ''}`,
        140
      );

      const writes: FirestoreBatchWriteSpec[] = [];

      // 1. Deduct stock in source shop
      writes.push({
        docPath: `tenants/${sourceTenantId}/products/${productId}`,
        fields: { stockQuantity: sourceRemainingStock },
        updateMaskFields: ['stockQuantity', 'updatedAt'],
        serverTimestampFields: ['updatedAt'],
      });

      // 2. Add stock in destination shop (update matching SKU/name or create new isolated product)
      let destProductId = '';
      let destPrevStock = 0;
      let destinationNewStock = quantity;

      if (matchedDestProduct && typeof matchedDestProduct.id === 'string') {
        destProductId = matchedDestProduct.id;
        destPrevStock = Number(matchedDestProduct.stockQuantity ?? 0) || 0;
        destinationNewStock = Number((destPrevStock + quantity).toFixed(4));
        writes.push({
          docPath: `tenants/${destinationTenantId}/products/${destProductId}`,
          fields: { stockQuantity: destinationNewStock },
          updateMaskFields: ['stockQuantity', 'updatedAt'],
          serverTimestampFields: ['updatedAt'],
        });
      } else {
        destProductId = makeMultiShopId('prod');
        destPrevStock = 0;
        destinationNewStock = quantity;
        writes.push({
          docPath: `tenants/${destinationTenantId}/products/${destProductId}`,
          fields: {
            tenantId: destinationTenantId,
            sku: clampServerStr(sourceProduct.sku || `SKU-${destProductId.slice(-6)}`, 64) || 'SKU-TRF',
            name: clampServerStr(sourceProduct.name || 'Transferred Product', 160) || 'Transferred Product',
            category: clampServerStr(sourceProduct.category || 'General', 80) || 'General',
            description: clampServerStr(sourceProduct.description || '', 800),
            purchasePrice: unitBuyingCost,
            sellingPrice: Math.max(0, Number(sourceProduct.sellingPrice ?? 0) || 0),
            stockQuantity: destinationNewStock,
            lowStockThreshold: Math.max(0, Number(sourceProduct.lowStockThreshold ?? 5) || 5),
            expiryDate: clampServerStr(sourceProduct.expiryDate || '', 32),
            unit: clampServerStr(sourceProduct.unit || 'pcs', 32) || 'pcs',
            isPublic: false,
            createdBy: caller.uid,
          },
          serverTimestampFields: ['createdAt', 'updatedAt'],
          mustNotExist: true,
        });
        if (unitBuyingCost >= 0) {
          writes.push({
            docPath: `tenants/${destinationTenantId}/productCosts/${destProductId}`,
            fields: {
              tenantId: destinationTenantId,
              productId: destProductId,
              buyingPrice: unitBuyingCost,
              suggestedBuyingPrice: unitBuyingCost,
              updatedBy: caller.uid,
            },
            serverTimestampFields: ['updatedAt'],
          });
        }
      }

      const transferItems = [
        {
          productId,
          productName: clampServerStr(sourceProduct.name || 'Product', 160),
          sku: clampServerStr(sourceProduct.sku || '', 64),
          quantity,
          unitCost: unitBuyingCost,
        },
      ];

      // 3. Outgoing transfer record in source shop
      writes.push({
        docPath: `tenants/${sourceTenantId}/stockTransfers/${sourceTransferId}`,
        fields: {
          tenantId: sourceTenantId,
          transferNumber,
          direction: 'outgoing',
          sourceLocation: sourceShopLabel,
          destinationLocation: destShopLabel,
          sourceTenantId,
          destinationTenantId,
          linkedTransferId: destinationTransferId,
          items: transferItems,
          status: 'completed',
          notes: notes || `Cross-shop transfer to ${destShopLabel}`,
          approvedByUid: caller.uid,
          approvedByName: actorName,
          approvedAtIso: nowIso,
          createdByUid: caller.uid,
          createdByName: actorName,
        },
        serverTimestampFields: ['createdAt', 'updatedAt'],
        mustNotExist: true,
      });

      // 4. Incoming transfer record in destination shop
      writes.push({
        docPath: `tenants/${destinationTenantId}/stockTransfers/${destinationTransferId}`,
        fields: {
          tenantId: destinationTenantId,
          transferNumber,
          direction: 'incoming',
          sourceLocation: sourceShopLabel,
          destinationLocation: destShopLabel,
          sourceTenantId,
          destinationTenantId,
          linkedTransferId: sourceTransferId,
          items: [{ ...transferItems[0], productId: destProductId }],
          status: 'completed',
          notes: notes || `Cross-shop transfer from ${sourceShopLabel}`,
          approvedByUid: caller.uid,
          approvedByName: actorName,
          approvedAtIso: nowIso,
          createdByUid: caller.uid,
          createdByName: actorName,
        },
        serverTimestampFields: ['createdAt', 'updatedAt'],
        mustNotExist: true,
      });

      // 5. Stock movements in BOTH shops
      writes.push({
        docPath: `tenants/${sourceTenantId}/stockMovements/${srcMoveId}`,
        fields: {
          tenantId: sourceTenantId,
          productId,
          productName: clampServerStr(sourceProduct.name || 'Product', 160),
          type: 'transfer_out',
          quantityChange: -quantity,
          previousStock: currentSourceStock,
          newStock: sourceRemainingStock,
          reason: clampServerStr(`Cross-shop transfer ${transferNumber} to ${destShopLabel}`, 300),
          unitCost: unitBuyingCost,
          referenceId: sourceTransferId,
          destinationShop: destShopLabel,
          performedBy: caller.uid,
          performedByName: actorName,
        },
        serverTimestampFields: ['createdAt'],
        mustNotExist: true,
      });

      writes.push({
        docPath: `tenants/${destinationTenantId}/stockMovements/${dstMoveId}`,
        fields: {
          tenantId: destinationTenantId,
          productId: destProductId,
          productName: clampServerStr(sourceProduct.name || 'Product', 160),
          type: 'transfer_in',
          quantityChange: quantity,
          previousStock: destPrevStock,
          newStock: destinationNewStock,
          reason: clampServerStr(`Cross-shop transfer ${transferNumber} from ${sourceShopLabel}`, 300),
          unitCost: unitBuyingCost,
          referenceId: destinationTransferId,
          destinationShop: sourceShopLabel,
          performedBy: caller.uid,
          performedByName: actorName,
        },
        serverTimestampFields: ['createdAt'],
        mustNotExist: true,
      });

      // 6. Immutable audit logs in BOTH shops + global audit trail
      const srcLogId = makeMultiShopId('log');
      const dstLogId = makeMultiShopId('log');
      const summaryText = clampServerStr(
        `Cross-shop stock transfer ${transferNumber}: ${quantity} x ${String(sourceProduct.name || '')} from ${sourceShopLabel} to ${destShopLabel}`,
        400
      );
      const baseAudit = {
        actorUid: caller.uid,
        actorEmail: clampServerStr(caller.email, 200),
        actorName,
        action: 'CROSS_SHOP_STOCK_TRANSFER',
        entityType: 'stockTransfer',
        summary: summaryText,
        previousValue: `${currentSourceStock}`,
        newValue: `${sourceRemainingStock} -> ${destinationNewStock}`,
      };
      writes.push({
        docPath: `tenants/${sourceTenantId}/auditLogs/${srcLogId}`,
        fields: { ...baseAudit, tenantId: sourceTenantId, entityId: sourceTransferId },
        serverTimestampFields: ['createdAt'],
      });
      writes.push({
        docPath: `tenants/${destinationTenantId}/auditLogs/${dstLogId}`,
        fields: { ...baseAudit, tenantId: destinationTenantId, entityId: destinationTransferId },
        serverTimestampFields: ['createdAt'],
      });
      writes.push({
        docPath: `auditLogs/${srcLogId}`,
        fields: { ...baseAudit, tenantId: sourceTenantId, entityId: sourceTransferId },
        serverTimestampFields: ['createdAt'],
      });

      await commitFirestoreBatchAsUser(writes, caller.token);

      res.json({
        success: true,
        transferNumber,
        sourceTransferId,
        destinationTransferId,
        sourceRemainingStock,
        destinationNewStock,
      });
    } catch (err) {
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Cross-shop stock transfer failed.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'STOCK_TRANSFER_ERROR', error: msg });
    }
  });

  // 2. Central Multi-Shop Employee Assignment, Transfer, Suspension & Granular Permissions
  app.post('/api/owner/employees/cross-shop-assign', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_UNVERIFIED', error: 'Verify your email before managing employees.' });
        return;
      }

      const body = (req.body ?? {}) as {
        action?: 'assign_to_shop' | 'transfer_shop' | 'suspend' | 'activate' | 'update_permissions';
        sourceTenantId?: string;
        targetTenantId?: string;
        employeeUid?: string;
        employeeEmail?: string;
        fullName?: string;
        role?: string;
        permissions?: Record<string, unknown>;
        deactivateSource?: boolean;
        reason?: string;
      };

      const action = body.action;
      const targetTenantId = clampServerStr(body.targetTenantId, 128);
      const sourceTenantId = clampServerStr(body.sourceTenantId, 128);
      const employeeUid = clampServerStr(body.employeeUid, 128);
      const employeeEmail = clampServerStr(body.employeeEmail, 200);
      const fullName = clampServerStr(body.fullName, 120) || employeeEmail.split('@')[0] || 'Staff Member';
      const VALID_STAFF_ROLES_SERVER = new Set([
        'manager', 'hospital_admin', 'clinic_manager', 'receptionist', 'records_officer',
        'nurse', 'doctor', 'specialist_doctor', 'dentist', 'lab_scientist',
        'radiology_staff', 'pharmacist', 'pharmacy_assistant', 'cashier',
        'salesperson', 'inventory_manager', 'customer_service',
        'inventory_clerk', 'accountant', 'insurance_officer', 'ward_manager', 'custom',
        'clinical_officer', 'dental_assistant', 'lab_technician', 'radiologist',
        'radiographer', 'ward_nurse', 'storekeeper', 'facility_admin',
      ]);
      const rawRole = clampServerStr(body.role, 40);
      const normalizedRole = rawRole === 'sales_staff' ? 'salesperson' : rawRole;
      const role = VALID_STAFF_ROLES_SERVER.has(normalizedRole) ? normalizedRole : 'salesperson';
      const reason = clampServerStr(body.reason, 240);

      if (
        !action ||
        !['assign_to_shop', 'transfer_shop', 'suspend', 'activate', 'update_permissions'].includes(action) ||
        !VALID_ID_REGEX.test(targetTenantId) ||
        !VALID_ID_REGEX.test(employeeUid)
      ) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PARAMS', error: 'Valid action, target shop, and employee UID are required.' });
        return;
      }

      const adminDiag = await evaluateSuperAdminCaller(caller);
      const isAdminCaller = adminDiag.isSystemAdmin;

      const targetTenant = await fetchFirestoreDocAsUser(`tenants/${targetTenantId}`, caller.token);
      if (!targetTenant) {
        res.status(404).json({ success: false, errorCode: 'SHOP_NOT_FOUND', error: 'Target shop not found.' });
        return;
      }
      if (!isAdminCaller && targetTenant.ownerId !== caller.uid) {
        res.status(403).json({ success: false, errorCode: 'OWNERSHIP_REQUIRED', error: 'You do not own the target shop.' });
        return;
      }
      if (!isAdminCaller && isTenantExpiredServer(targetTenant)) {
        res.status(403).json({ success: false, errorCode: 'SUBSCRIPTION_EXPIRED', error: 'Target shop subscription is expired. Renew it to modify staff assignments.' });
        return;
      }

      if (sourceTenantId && sourceTenantId !== targetTenantId) {
        if (!VALID_ID_REGEX.test(sourceTenantId)) {
          res.status(400).json({ success: false, errorCode: 'INVALID_SOURCE_SHOP', error: 'Invalid source shop ID.' });
          return;
        }
        const sourceTenant = await fetchFirestoreDocAsUser(`tenants/${sourceTenantId}`, caller.token);
        if (!sourceTenant || (!isAdminCaller && sourceTenant.ownerId !== caller.uid)) {
          res.status(403).json({ success: false, errorCode: 'SOURCE_OWNERSHIP_REQUIRED', error: 'You do not own the source shop.' });
          return;
        }
      }

      const existingTargetEmp = await fetchFirestoreDocAsUser(
        `tenants/${targetTenantId}/employees/${employeeUid}`,
        caller.token
      );
      const p = (body.permissions ?? {}) as Record<string, unknown>;
      const permFields: Record<string, unknown> = {
        canViewDashboard: p.canViewDashboard !== false,
        canManageSales: Boolean(p.canManageSales),
        canEditSales: Boolean(p.canEditSales),
        canManageOrders: Boolean(p.canManageOrders),
        canManageMarketplace: Boolean(p.canManageMarketplace),
        canManageInventory: Boolean(p.canManageInventory),
        canTransferStock: Boolean(p.canTransferStock),
        canViewBuyingCosts: Boolean(p.canViewBuyingCosts),
        canManageExpenses: Boolean(p.canManageExpenses),
        canManageCustomers: Boolean(p.canManageCustomers),
        canManageSms: Boolean(p.canManageSms),
        canManageFollowUps: Boolean(p.canManageFollowUps),
        canManageDebts: Boolean(p.canManageDebts),
        canManageSavings: Boolean(p.canManageSavings),
        canManageSuppliers: Boolean(p.canManageSuppliers),
        canViewReports: Boolean(p.canViewReports),
        canManageTeam: Boolean(p.canManageTeam),
        canViewAuditTrail: Boolean(p.canViewAuditTrail),
        canManageSettings: Boolean(p.canManageSettings),
        canManagePatients: Boolean(p.canManagePatients),
        canManageTriage: Boolean(p.canManageTriage),
        canManageConsultations: Boolean(p.canManageConsultations),
        canManageLab: Boolean(p.canManageLab),
        canManageDental: Boolean(p.canManageDental),
        canManageRadiology: Boolean(p.canManageRadiology),
        canManagePrescriptions: Boolean(p.canManagePrescriptions),
        canManageInpatient: Boolean(p.canManageInpatient),
        canManageInsurance: Boolean(p.canManageInsurance),
        canManageMedicalCatalogue: Boolean(p.canManageMedicalCatalogue),
      };

      const writes: FirestoreBatchWriteSpec[] = [];
      let message = 'Employee assignment updated.';

      if (action === 'suspend' || action === 'activate') {
        if (!existingTargetEmp) {
          res.status(404).json({ success: false, errorCode: 'EMPLOYEE_NOT_FOUND', error: 'Employee record not found in target shop.' });
          return;
        }
        const activeFlag = action === 'activate';
        writes.push({
          docPath: `tenants/${targetTenantId}/employees/${employeeUid}`,
          fields: {
            isActive: activeFlag,
            status: activeFlag ? 'active' : 'suspended',
            suspendedReason: activeFlag ? '' : reason || 'Suspended by shop owner',
          },
          updateMaskFields: ['isActive', 'status', 'suspendedReason', 'updatedAt'],
          serverTimestampFields: ['updatedAt'],
        });
        message = activeFlag ? `${fullName} reactivated in ${String(targetTenant.name || '')}.` : `${fullName} suspended from ${String(targetTenant.name || '')}.`;
      } else if (action === 'update_permissions') {
        if (!existingTargetEmp) {
          res.status(404).json({ success: false, errorCode: 'EMPLOYEE_NOT_FOUND', error: 'Employee record not found in target shop.' });
          return;
        }
        const updateFields: Record<string, unknown> = {
          fullName,
          role,
          ...permFields,
        };
        writes.push({
          docPath: `tenants/${targetTenantId}/employees/${employeeUid}`,
          fields: updateFields,
          updateMaskFields: [...Object.keys(updateFields), 'updatedAt'],
          serverTimestampFields: ['updatedAt'],
        });
        message = `Permissions updated for ${fullName} in ${String(targetTenant.name || '')}.`;
      } else {
        // assign_to_shop or transfer_shop
        if (existingTargetEmp) {
          const updateFields: Record<string, unknown> = {
            fullName,
            role,
            isActive: true,
            status: 'active',
            suspendedReason: '',
            ...permFields,
          };
          writes.push({
            docPath: `tenants/${targetTenantId}/employees/${employeeUid}`,
            fields: updateFields,
            updateMaskFields: [...Object.keys(updateFields), 'updatedAt'],
            serverTimestampFields: ['updatedAt'],
          });
        } else {
          writes.push({
            docPath: `tenants/${targetTenantId}/employees/${employeeUid}`,
            fields: {
              tenantId: targetTenantId,
              userId: employeeUid,
              inviteId: '',
              email: employeeEmail || 'staff@ferticare.local',
              fullName,
              role,
              isActive: true,
              status: 'active',
              ...permFields,
            },
            serverTimestampFields: ['createdAt', 'updatedAt'],
            mustNotExist: true,
          });
        }

        if (action === 'transfer_shop' && body.deactivateSource && sourceTenantId && sourceTenantId !== targetTenantId) {
          const existingSrcEmp = await fetchFirestoreDocAsUser(
            `tenants/${sourceTenantId}/employees/${employeeUid}`,
            caller.token
          );
          if (existingSrcEmp) {
            writes.push({
              docPath: `tenants/${sourceTenantId}/employees/${employeeUid}`,
              fields: {
                isActive: false,
                status: 'inactive',
                suspendedReason: reason || `Transferred to ${String(targetTenant.name || targetTenantId)}`,
              },
              updateMaskFields: ['isActive', 'status', 'suspendedReason', 'updatedAt'],
              serverTimestampFields: ['updatedAt'],
            });
          }
        }
        message =
          action === 'transfer_shop'
            ? `${fullName} transferred to ${String(targetTenant.name || targetTenantId)}.`
            : `${fullName} assigned to ${String(targetTenant.name || targetTenantId)}.`;
      }

      const logId = makeMultiShopId('log');
      const actorName = clampServerStr(caller.email.split('@')[0] || 'Shop Owner', 120) || 'Shop Owner';
      const auditFields = {
        tenantId: targetTenantId,
        actorUid: caller.uid,
        actorEmail: clampServerStr(caller.email, 200),
        actorName,
        action: `EMPLOYEE_${action.toUpperCase()}`,
        entityType: 'employee',
        entityId: employeeUid,
        summary: clampServerStr(`${message}${reason ? ` — ${reason}` : ''}`, 400),
        newValue: clampServerStr(`${role} @ ${String(targetTenant.name || targetTenantId)}`, 400),
      };
      writes.push({
        docPath: `tenants/${targetTenantId}/auditLogs/${logId}`,
        fields: auditFields,
        serverTimestampFields: ['createdAt'],
      });
      writes.push({
        docPath: `auditLogs/${logId}`,
        fields: auditFields,
        serverTimestampFields: ['createdAt'],
      });

      await commitFirestoreBatchAsUser(writes, caller.token);

      // Best-effort append targetTenantId to employee's authorizedTenantIds so they discover the new shop immediately
      if (action === 'assign_to_shop' || action === 'transfer_shop') {
        try {
          const transformUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents:commit`;
          const userDocName = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/users/${employeeUid}`;
          const tResp = await fetch(transformUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${caller.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              writes: [
                {
                  transform: {
                    document: userDocName,
                    fieldTransforms: [
                      {
                        fieldPath: 'authorizedTenantIds',
                        appendMissingElements: { values: [{ stringValue: targetTenantId }] },
                      },
                      {
                        fieldPath: 'updatedAt',
                        setToServerValue: 'REQUEST_TIME',
                      },
                    ],
                  },
                },
              ],
            }),
          });
          if (tResp.status === 401 || tResp.status === 403) {
            const detail = await parseFirestoreHttpErrorDetail(tResp);
            logFirestoreAccessDenial('WRITE', 'users/authorizedTenantIds', tResp.status, detail);
          }
        } catch {
          // Non-blocking: employee may already have targetTenantId listed
        }
      }

      res.json({ success: true, message });
    } catch (err) {
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Employee update failed.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'EMPLOYEE_MANAGE_ERROR', error: msg });
    }
  });

  // =========================================================================
  // TEAM MANAGEMENT: DIRECT STAFF CREATION, EXISTING USER ASSIGNMENT, SMS INVITE & PASSWORD RESET
  // =========================================================================

  const normalizePhoneKeyServer = (raw: string): string => {
    const check = normalizeAndValidatePhone(raw);
    if (!check.valid) return '';
    return check.normalized.replace(/^\+/, '');
  };

  const buildSanitizedPermFields = (p: Record<string, unknown>, isOwnerCaller: boolean): Record<string, unknown> => ({
    canViewDashboard: p.canViewDashboard !== false,
    canManageSales: Boolean(p.canManageSales),
    canEditSales: Boolean(p.canEditSales),
    canManageOrders: Boolean(p.canManageOrders),
    canManageMarketplace: Boolean(p.canManageMarketplace),
    canManageInventory: Boolean(p.canManageInventory),
    canTransferStock: Boolean(p.canTransferStock),
    canViewBuyingCosts: isOwnerCaller ? Boolean(p.canViewBuyingCosts) : false,
    canManageExpenses: Boolean(p.canManageExpenses),
    canManageCustomers: Boolean(p.canManageCustomers),
    canManageSms: Boolean(p.canManageSms),
    canManageFollowUps: Boolean(p.canManageFollowUps),
    canManageDebts: Boolean(p.canManageDebts),
    canManageSavings: Boolean(p.canManageSavings),
    canManageSuppliers: Boolean(p.canManageSuppliers),
    canViewReports: Boolean(p.canViewReports),
    canManageTeam: Boolean(p.canManageTeam),
    canViewAuditTrail: Boolean(p.canViewAuditTrail),
    canManageSettings: Boolean(p.canManageSettings),
    canManagePatients: Boolean(p.canManagePatients),
    canManageTriage: Boolean(p.canManageTriage),
    canManageConsultations: Boolean(p.canManageConsultations),
    canManageLab: Boolean(p.canManageLab),
    canManageDental: Boolean(p.canManageDental),
    canManageRadiology: Boolean(p.canManageRadiology),
    canManagePrescriptions: Boolean(p.canManagePrescriptions),
    canManageInpatient: Boolean(p.canManageInpatient),
    canManageInsurance: Boolean(p.canManageInsurance),
    canManageMedicalCatalogue: Boolean(p.canManageMedicalCatalogue),
  });

  // 2a. Direct Staff Account Creation by Shop Owner / Super Admin
  app.post('/api/team/create-staff-direct', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_UNVERIFIED', error: 'Verify your email before creating staff accounts.' });
        return;
      }
      if (!FIREBASE_API_KEY) {
        res.status(503).json({ success: false, errorCode: 'AUTH_NOT_CONFIGURED', error: 'Firebase Auth API key is not configured on the server.' });
        return;
      }

      const body = (req.body ?? {}) as {
        tenantId?: string;
        fullName?: string;
        phone?: string;
        email?: string;
        jobTitle?: string;
        branchName?: string;
        role?: string;
        isActive?: boolean;
        temporaryPassword?: string;
        permissions?: Record<string, unknown>;
        sendResetEmail?: boolean;
        sendWelcomeSms?: boolean;
      };

      const tenantId = clampServerStr(body.tenantId, 128);
      const fullName = clampServerStr(body.fullName, 120);
      const rawPhone = clampServerStr(body.phone, 40);
      const rawEmail = clampServerStr(body.email, 200).toLowerCase();
      const jobTitle = clampServerStr(body.jobTitle, 120);
      const branchName = clampServerStr(body.branchName, 120) || 'Main Shop';
      const VALID_DIRECT_STAFF_ROLES = new Set([
        'manager', 'hospital_admin', 'clinic_manager', 'receptionist', 'records_officer',
        'nurse', 'doctor', 'specialist_doctor', 'dentist', 'lab_scientist',
        'radiology_staff', 'pharmacist', 'pharmacy_assistant', 'cashier',
        'salesperson', 'inventory_manager', 'customer_service',
        'inventory_clerk', 'accountant', 'insurance_officer', 'ward_manager', 'custom',
        'clinical_officer', 'dental_assistant', 'lab_technician', 'radiologist',
        'radiographer', 'ward_nurse', 'storekeeper', 'facility_admin',
      ]);
      const rawRoleInput = clampServerStr(body.role, 40);
      const mappedRoleInput = rawRoleInput === 'sales_staff' ? 'salesperson' : rawRoleInput;
      const role = VALID_DIRECT_STAFF_ROLES.has(mappedRoleInput) ? mappedRoleInput : 'salesperson';
      const isActive = body.isActive !== false;

      if (!VALID_ID_REGEX.test(tenantId) || fullName.length < 2) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PARAMS', error: 'Valid shop ID and staff full name are required.' });
        return;
      }

      const phoneCheck = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
      if (rawPhone && (!phoneCheck || !phoneCheck.valid)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PHONE', error: 'Please enter a valid Tanzanian (07/06/+255) or international phone number.' });
        return;
      }
      const normalizedPhone = phoneCheck?.valid ? phoneCheck.normalized : '';
      const phoneKey = normalizedPhone ? normalizedPhone.replace(/^\+/, '') : '';

      const effectiveEmail =
        rawEmail ||
        (phoneKey ? `staff.${phoneKey}@ferticare-staff.local` : '');

      if (!effectiveEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
        res.status(400).json({ success: false, errorCode: 'CONTACT_REQUIRED', error: 'Provide either a valid email address or mobile phone number for the staff account.' });
        return;
      }

      const adminDiag = await evaluateSuperAdminCaller(caller);
      const isAdminCaller = adminDiag.isSystemAdmin;
      const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenantDoc) {
        res.status(404).json({ success: false, errorCode: 'SHOP_NOT_FOUND', error: 'Shop not found.' });
        return;
      }
      if (!isAdminCaller && tenantDoc.ownerId !== caller.uid) {
        res.status(403).json({ success: false, errorCode: 'OWNERSHIP_REQUIRED', error: 'Only the Shop Owner or Super Admin can create staff accounts.' });
        return;
      }
      if (!isAdminCaller && isTenantExpiredServer(tenantDoc)) {
        res.status(403).json({ success: false, errorCode: 'SUBSCRIPTION_EXPIRED', error: 'Shop subscription is expired. Renew your plan before adding staff.' });
        return;
      }

      // Check seat limit
      const existingEmps = await fetchFirestoreCollectionAllAsUser(`tenants/${tenantId}/employees`, caller.token, 100, 200).catch(() => []);
      const activeSeats = existingEmps.filter((e) => e.isActive !== false).length;
      const maxSeats = Number(tenantDoc.maxStaffAccounts || 5);
      if (isActive && activeSeats >= maxSeats && !isAdminCaller) {
        res.status(400).json({
          success: false,
          errorCode: 'STAFF_LIMIT_REACHED',
          error: `Staff seat limit reached (${activeSeats}/${maxSeats}). Upgrade your subscription or deactivate an unused staff account.`,
        });
        return;
      }

      // Check if phone is already linked in phoneLoginIndex
      if (phoneKey) {
        const existingIndex = await fetchFirestoreDocAsUser(`phoneLoginIndex/${phoneKey}`, caller.token).catch(() => null);
        if (existingIndex && existingIndex.uid) {
          res.status(409).json({
            success: false,
            errorCode: 'USER_ALREADY_EXISTS',
            error: 'A FERTICARE account with this phone number already exists. Use "Assign Existing User" to add them to this shop without creating a duplicate account.',
          });
          return;
        }
      }

      const providedPass = typeof body.temporaryPassword === 'string' ? body.temporaryPassword.trim() : '';
      const generatedPassword =
        providedPass.length >= 6
          ? providedPass.slice(0, 64)
          : `Fc${crypto.randomBytes(4).toString('hex').toUpperCase()}!9`;

      // 1. Create Firebase Auth account via Identity Toolkit REST API
      const signUpResp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: effectiveEmail,
            password: generatedPassword,
            returnSecureToken: true,
          }),
        }
      );
      const signUpJson = (await signUpResp.json().catch(() => ({}))) as {
        localId?: string;
        idToken?: string;
        error?: { message?: string };
      };
      if (!signUpResp.ok || !signUpJson.localId || !signUpJson.idToken) {
        const fbMsg = signUpJson.error?.message || 'Unable to create Firebase Auth account.';
        if (fbMsg.includes('EMAIL_EXISTS')) {
          res.status(409).json({
            success: false,
            errorCode: 'EMAIL_EXISTS',
            error: 'This email is already registered on FERTICARE ERP. Use "Assign Existing User" or send an Activation Link instead.',
          });
          return;
        }
        res.status(400).json({ success: false, errorCode: 'AUTH_CREATE_FAILED', error: fbMsg });
        return;
      }

      const newUid = signUpJson.localId;
      const newUserIdToken = signUpJson.idToken;

      // Update Firebase Auth displayName
      await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:update?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            idToken: newUserIdToken,
            displayName: fullName,
            returnSecureToken: false,
          }),
        }
      ).catch(() => {});

      const permFields = buildSanitizedPermFields((body.permissions ?? {}) as Record<string, unknown>, true);

      // 2. Write tenants/{tenantId}/employees/{newUid} and audit log using Owner's verified token
      const logId = makeMultiShopId('log');
      const actorName = clampServerStr(caller.email.split('@')[0] || 'Shop Owner', 120) || 'Shop Owner';
      const empFields: Record<string, unknown> = {
        tenantId,
        userId: newUid,
        inviteId: '',
        email: effectiveEmail,
        fullName,
        role,
        branchName,
        phone: normalizedPhone,
        customRoleName: jobTitle,
        isActive,
        status: isActive ? 'active' : 'inactive',
        ...permFields,
      };
      const auditFields = {
        tenantId,
        actorUid: caller.uid,
        actorEmail: clampServerStr(caller.email, 200),
        actorName,
        action: 'EMPLOYEE_DIRECT_CREATE',
        entityType: 'employee',
        entityId: newUid,
        summary: clampServerStr(`Created staff account directly for ${fullName} (${role}) in ${String(tenantDoc.name || tenantId)}.`, 400),
        newValue: clampServerStr(`${fullName} · ${effectiveEmail}${normalizedPhone ? ` · ${normalizedPhone}` : ''}`, 400),
      };

      await commitFirestoreBatchAsUser(
        [
          {
            docPath: `tenants/${tenantId}/employees/${newUid}`,
            fields: empFields,
            serverTimestampFields: ['createdAt', 'updatedAt'],
          },
          {
            docPath: `tenants/${tenantId}/auditLogs/${logId}`,
            fields: auditFields,
            serverTimestampFields: ['createdAt'],
          },
          {
            docPath: `auditLogs/${logId}`,
            fields: auditFields,
            serverTimestampFields: ['createdAt'],
          },
        ],
        caller.token
      );

      // 3. Create users/{newUid} profile doc (allowed via owner-created staff rule or admin)
      await commitFirestoreDocAsUser(
        `users/${newUid}`,
        {
          uid: newUid,
          email: effectiveEmail,
          displayName: fullName,
          phone: normalizedPhone,
          role: 'shop_staff',
          tenantId,
          authorizedTenantIds: [tenantId],
        },
        ['createdAt', 'updatedAt'],
        caller.token
      ).catch((e) => {
        if (e instanceof FirestoreAccessError) {
          logFirestoreAccessDenial('WRITE', 'users/new-staff-profile', e.firestoreStatus, e.firestoreDetail);
        }
      });

      // 4. Write phoneLoginIndex/{phoneKey} using the new staff member's own signed-in token
      if (phoneKey) {
        await commitFirestoreDocAsUser(
          `phoneLoginIndex/${phoneKey}`,
          {
            phoneKey,
            uid: newUid,
            email: effectiveEmail,
          },
          ['updatedAt'],
          newUserIdToken
        ).catch((e) => {
          if (e instanceof FirestoreAccessError) {
            logFirestoreAccessDenial('WRITE', 'phoneLoginIndex/new-staff', e.firestoreStatus, e.firestoreDetail);
          }
        });
      }

      // 5. Trigger Firebase Verification Email + optional Password Reset Email when a real email was entered
      let emailVerificationSent = false;
      let passwordResetEmailSent = false;
      if (rawEmail) {
        const verResp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken: newUserIdToken }),
          }
        ).catch(() => null);
        emailVerificationSent = Boolean(verResp?.ok);

        if (body.sendResetEmail) {
          const resetResp = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: rawEmail }),
            }
          ).catch(() => null);
          passwordResetEmailSent = Boolean(resetResp?.ok);
        }
      }

      // 6. Optional Welcome SMS via shop NextSMS gateway
      let welcomeSmsSent = false;
      let welcomeSmsError = '';
      if (body.sendWelcomeSms && normalizedPhone) {
        try {
          const creds = await resolveShopSmsCredentials(tenantId, caller.token);
          const loginHint = rawEmail || normalizedPhone;
          const smsText = `Karibu ${String(tenantDoc.name || 'FERTICARE')}! Akaunti yako ya mfanyakazi iko tayari. Ingia kwa: ${loginHint} | Nenosiri la muda: ${generatedPassword}. Tafadhali badili nenosiri baada ya kuingia.`;
          const smsRes = await callNextSmsSendSingle(creds.token, creds.senderId, normalizedPhone.replace(/^\+/, ''), smsText);
          welcomeSmsSent = smsRes.ok;
          if (!smsRes.ok) welcomeSmsError = smsRes.error || 'SMS delivery failed';
        } catch (smsErr) {
          welcomeSmsError = smsErr instanceof Error ? smsErr.message : 'SMS gateway not configured';
        }
      }

      res.json({
        success: true,
        employeeUid: newUid,
        loginEmail: effectiveEmail,
        loginPhone: normalizedPhone,
        temporaryPassword: generatedPassword,
        emailVerificationSent,
        passwordResetEmailSent,
        welcomeSmsSent,
        welcomeSmsError,
        message: `Staff account created for ${fullName} in ${String(tenantDoc.name || tenantId)}.`,
      });
    } catch (err) {
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to create staff account.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'CREATE_STAFF_ERROR', error: msg });
    }
  });

  // 2b. Assign Existing Registered User to a Shop (by Phone Number or Email across owned shops / platform)
  app.post('/api/team/assign-existing-user', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_UNVERIFIED', error: 'Verify your email before assigning staff.' });
        return;
      }

      const body = (req.body ?? {}) as {
        tenantId?: string;
        identifier?: string;
        fullName?: string;
        jobTitle?: string;
        branchName?: string;
        role?: string;
        permissions?: Record<string, unknown>;
        ownedShopIds?: string[];
      };

      const tenantId = clampServerStr(body.tenantId, 128);
      const identifier = clampServerStr(body.identifier, 200);
      const jobTitle = clampServerStr(body.jobTitle, 120);
      const branchName = clampServerStr(body.branchName, 120) || 'Main Shop';
      const VALID_ASSIGN_STAFF_ROLES = new Set([
        'manager', 'hospital_admin', 'clinic_manager', 'receptionist', 'records_officer',
        'nurse', 'doctor', 'specialist_doctor', 'dentist', 'lab_scientist',
        'radiology_staff', 'pharmacist', 'pharmacy_assistant', 'cashier',
        'salesperson', 'inventory_manager', 'customer_service',
        'inventory_clerk', 'accountant', 'insurance_officer', 'ward_manager', 'custom',
        'clinical_officer', 'dental_assistant', 'lab_technician', 'radiologist',
        'radiographer', 'ward_nurse', 'storekeeper', 'facility_admin',
      ]);
      const rawAssignRole = clampServerStr(body.role, 40);
      const mappedAssignRole = rawAssignRole === 'sales_staff' ? 'salesperson' : rawAssignRole;
      const role = VALID_ASSIGN_STAFF_ROLES.has(mappedAssignRole) ? mappedAssignRole : 'salesperson';

      if (!VALID_ID_REGEX.test(tenantId) || identifier.length < 3) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PARAMS', error: 'Valid shop ID and staff phone number or email are required.' });
        return;
      }

      const adminDiag = await evaluateSuperAdminCaller(caller);
      const isAdminCaller = adminDiag.isSystemAdmin;
      const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenantDoc) {
        res.status(404).json({ success: false, errorCode: 'SHOP_NOT_FOUND', error: 'Target shop not found.' });
        return;
      }
      if (!isAdminCaller && tenantDoc.ownerId !== caller.uid) {
        res.status(403).json({ success: false, errorCode: 'OWNERSHIP_REQUIRED', error: 'Only the Shop Owner or Super Admin can assign staff.' });
        return;
      }
      if (!isAdminCaller && isTenantExpiredServer(tenantDoc)) {
        res.status(403).json({ success: false, errorCode: 'SUBSCRIPTION_EXPIRED', error: 'Shop subscription is expired.' });
        return;
      }

      let foundUid = '';
      let foundEmail = '';
      let foundName = clampServerStr(body.fullName, 120);
      let foundPhone = '';

      // Lookup 1: Phone number via phoneLoginIndex (works for ANY registered user on the platform!)
      const phoneKey = normalizePhoneKeyServer(identifier);
      if (phoneKey) {
        const idx = await fetchFirestoreDocAsUser(`phoneLoginIndex/${phoneKey}`, caller.token).catch(() => null);
        if (idx && typeof idx.uid === 'string' && VALID_ID_REGEX.test(idx.uid)) {
          foundUid = idx.uid;
          foundEmail = String(idx.email || '').trim().toLowerCase();
          foundPhone = `+${phoneKey}`;
        }
      }

      // Lookup 2: Owner's other shops' employees (by email or phone) for fast cross-shop assignment
      const cleanEmailLower = identifier.includes('@') ? identifier.toLowerCase() : '';
      if (!foundUid && Array.isArray(body.ownedShopIds)) {
        for (const sid of body.ownedShopIds.slice(0, 20)) {
          if (typeof sid !== 'string' || !VALID_ID_REGEX.test(sid)) continue;
          const emps = await fetchFirestoreCollectionAllAsUser(`tenants/${sid}/employees`, caller.token, 100, 200).catch(() => []);
          const match = emps.find((e) => {
            const eEmail = String(e.email || '').trim().toLowerCase();
            const ePhoneKey = normalizePhoneKeyServer(String(e.phone || ''));
            return (cleanEmailLower && eEmail === cleanEmailLower) || (phoneKey && ePhoneKey === phoneKey);
          });
          if (match) {
            foundUid = String(match.userId || match.id || '').trim();
            foundEmail = String(match.email || cleanEmailLower).trim().toLowerCase();
            if (!foundName) foundName = String(match.fullName || '').trim();
            if (!foundPhone) foundPhone = String(match.phone || '').trim();
            break;
          }
        }
      }

      // Lookup 3: Super Admin direct users lookup
      if (!foundUid && isAdminCaller) {
        const allUsers = await fetchFirestoreCollectionAllAsUser('users', caller.token, 300, 1200).catch(() => []);
        const match = allUsers.find((u) => {
          const uEmail = String(u.email || '').trim().toLowerCase();
          const uPhoneKey = normalizePhoneKeyServer(String(u.phone || ''));
          return (cleanEmailLower && uEmail === cleanEmailLower) || (phoneKey && uPhoneKey === phoneKey);
        });
        if (match) {
          foundUid = String(match.uid || match.id || '').trim();
          foundEmail = String(match.email || cleanEmailLower).trim().toLowerCase();
          if (!foundName) foundName = String(match.displayName || '').trim();
          if (!foundPhone) foundPhone = String(match.phone || '').trim();
        }
      }

      if (!foundUid || !foundEmail) {
        res.status(404).json({
          success: false,
          requiresActivationLink: true,
          errorCode: 'USER_NOT_FOUND_DIRECT',
          error: 'Could not locate an existing registered account directly from that email/phone. Send them an Email or SMS Activation Link instead, or ask them to save their phone number in Profile Settings.',
        });
        return;
      }

      const finalName = foundName || foundEmail.split('@')[0] || 'Staff Member';
      const permFields = buildSanitizedPermFields((body.permissions ?? {}) as Record<string, unknown>, true);
      const existingEmp = await fetchFirestoreDocAsUser(`tenants/${tenantId}/employees/${foundUid}`, caller.token).catch(() => null);
      const logId = makeMultiShopId('log');
      const actorName = clampServerStr(caller.email.split('@')[0] || 'Shop Owner', 120) || 'Shop Owner';
      const writes: FirestoreBatchWriteSpec[] = [];

      if (existingEmp) {
        const updateFields: Record<string, unknown> = {
          fullName: finalName,
          role,
          branchName,
          customRoleName: jobTitle,
          phone: foundPhone || String(existingEmp.phone || ''),
          isActive: true,
          status: 'active',
          suspendedReason: '',
          ...permFields,
        };
        writes.push({
          docPath: `tenants/${tenantId}/employees/${foundUid}`,
          fields: updateFields,
          updateMaskFields: [...Object.keys(updateFields), 'updatedAt'],
          serverTimestampFields: ['updatedAt'],
        });
      } else {
        writes.push({
          docPath: `tenants/${tenantId}/employees/${foundUid}`,
          fields: {
            tenantId,
            userId: foundUid,
            inviteId: '',
            email: foundEmail,
            fullName: finalName,
            role,
            branchName,
            phone: foundPhone,
            customRoleName: jobTitle,
            isActive: true,
            status: 'active',
            ...permFields,
          },
          serverTimestampFields: ['createdAt', 'updatedAt'],
        });
      }

      const auditFields = {
        tenantId,
        actorUid: caller.uid,
        actorEmail: clampServerStr(caller.email, 200),
        actorName,
        action: 'EMPLOYEE_ASSIGN_EXISTING',
        entityType: 'employee',
        entityId: foundUid,
        summary: clampServerStr(`Assigned existing registered user ${finalName} (${foundEmail}) to ${String(tenantDoc.name || tenantId)} as ${role}.`, 400),
        newValue: clampServerStr(`${role} @ ${String(tenantDoc.name || tenantId)}`, 400),
      };
      writes.push({
        docPath: `tenants/${tenantId}/auditLogs/${logId}`,
        fields: auditFields,
        serverTimestampFields: ['createdAt'],
      });
      writes.push({
        docPath: `auditLogs/${logId}`,
        fields: auditFields,
        serverTimestampFields: ['createdAt'],
      });

      await commitFirestoreBatchAsUser(writes, caller.token);

      // Append tenantId to user's authorizedTenantIds so multi-shop staff switching activates immediately
      try {
        const transformUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents:commit`;
        const userDocName = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/users/${foundUid}`;
        const tResp = await fetch(transformUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${caller.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            writes: [
              {
                transform: {
                  document: userDocName,
                  fieldTransforms: [
                    {
                      fieldPath: 'authorizedTenantIds',
                      appendMissingElements: { values: [{ stringValue: tenantId }] },
                    },
                    {
                      fieldPath: 'updatedAt',
                      setToServerValue: 'REQUEST_TIME',
                    },
                  ],
                },
              },
            ],
          }),
        });
        if (tResp.status === 401 || tResp.status === 403) {
          const detail = await parseFirestoreHttpErrorDetail(tResp);
          logFirestoreAccessDenial('WRITE', 'users/authorizedTenantIds', tResp.status, detail);
        }
      } catch {
        // Non-blocking
      }

      res.json({
        success: true,
        employeeUid: foundUid,
        email: foundEmail,
        fullName: finalName,
        message: `${finalName} has been assigned to ${String(tenantDoc.name || tenantId)} and can switch to this shop immediately.`,
      });
    } catch (err) {
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to assign existing user.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'ASSIGN_EXISTING_ERROR', error: msg });
    }
  });

  // 2c. Send Staff Invitation via SMS with Direct Activation Link
  app.post('/api/team/send-invite-sms', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_UNVERIFIED', error: 'Verify your email first.' });
        return;
      }
      const body = (req.body ?? {}) as {
        tenantId?: string;
        phone?: string;
        staffName?: string;
        inviteCode?: string;
        activationUrl?: string;
        roleLabel?: string;
      };
      const tenantId = clampServerStr(body.tenantId, 128);
      const rawPhone = clampServerStr(body.phone, 40);
      const staffName = clampServerStr(body.staffName, 120) || 'Team Member';
      const inviteCode = clampServerStr(body.inviteCode, 64);
      const activationUrl = clampServerStr(body.activationUrl, 300);
      const roleLabel = clampServerStr(body.roleLabel, 80) || 'Staff';

      if (!VALID_ID_REGEX.test(tenantId) || !inviteCode) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PARAMS', error: 'Shop ID and invite code are required.' });
        return;
      }
      const phoneCheck = normalizeAndValidatePhone(rawPhone);
      if (!phoneCheck.valid) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PHONE', error: 'Enter a valid Tanzanian (07/06/+255) or international phone number.' });
        return;
      }

      const adminDiag = await evaluateSuperAdminCaller(caller);
      const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!tenantDoc || (!adminDiag.isSystemAdmin && tenantDoc.ownerId !== caller.uid)) {
        res.status(403).json({ success: false, errorCode: 'OWNERSHIP_REQUIRED', error: 'Only the Shop Owner or Super Admin can send staff SMS invitations.' });
        return;
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      const shopName = String(tenantDoc.name || 'FERTICARE Shop');
      const linkPart = activationUrl ? ` Fungua: ${activationUrl}` : '';
      const smsText = `Habari ${staffName}, umealikwa kujiunga na ${shopName} kama ${roleLabel} kwenye FERTICARE ERP. Code: ${inviteCode}.${linkPart}`;
      const sendRes = await callNextSmsSendSingle(creds.token, creds.senderId, phoneCheck.normalized.replace(/^\+/, ''), smsText);
      if (!sendRes.ok) {
        res.status(502).json({ success: false, errorCode: 'SMS_FAILED', error: sendRes.error || 'NextSMS failed to send invitation SMS.' });
        return;
      }

      res.json({
        success: true,
        sentTo: phoneCheck.normalized,
        message: `SMS invitation sent to ${phoneCheck.normalized}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send SMS invitation.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'INVITE_SMS_ERROR', error: msg });
    }
  });

  // 2d. Trigger Staff Password Reset Email (Owner / Super Admin)
  app.post('/api/team/reset-staff-password', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_UNVERIFIED', error: 'Verify your email first.' });
        return;
      }
      if (!FIREBASE_API_KEY) {
        res.status(503).json({ success: false, errorCode: 'AUTH_NOT_CONFIGURED', error: 'Firebase Auth API key not configured.' });
        return;
      }
      const body = (req.body ?? {}) as { tenantId?: string; employeeId?: string };
      const tenantId = clampServerStr(body.tenantId, 128);
      const employeeId = clampServerStr(body.employeeId, 128);
      if (!VALID_ID_REGEX.test(tenantId) || !VALID_ID_REGEX.test(employeeId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PARAMS', error: 'Valid shop ID and employee ID are required.' });
        return;
      }

      const adminDiag = await evaluateSuperAdminCaller(caller);
      const [tenantDoc, empDoc] = await Promise.all([
        fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token),
        fetchFirestoreDocAsUser(`tenants/${tenantId}/employees/${employeeId}`, caller.token),
      ]);
      if (!tenantDoc || (!adminDiag.isSystemAdmin && tenantDoc.ownerId !== caller.uid)) {
        res.status(403).json({ success: false, errorCode: 'OWNERSHIP_REQUIRED', error: 'Only the Shop Owner or Super Admin can reset staff passwords.' });
        return;
      }
      if (!empDoc) {
        res.status(404).json({ success: false, errorCode: 'EMPLOYEE_NOT_FOUND', error: 'Staff member not found.' });
        return;
      }
      const staffEmail = String(empDoc.email || '').trim().toLowerCase();
      if (!staffEmail || staffEmail.endsWith('@ferticare-staff.local')) {
        res.status(400).json({
          success: false,
          errorCode: 'NO_REAL_EMAIL',
          error: 'This staff account does not have a deliverable email address. Ask them to add a real email or use a direct activation link.',
        });
        return;
      }

      const resetResp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: staffEmail }),
        }
      );
      if (!resetResp.ok) {
        const errJson = (await resetResp.json().catch(() => ({}))) as { error?: { message?: string } };
        res.status(400).json({ success: false, errorCode: 'RESET_FAILED', error: errJson.error?.message || 'Failed to send password reset email.' });
        return;
      }

      const logId = makeMultiShopId('log');
      const actorName = clampServerStr(caller.email.split('@')[0] || 'Shop Owner', 120) || 'Shop Owner';
      const auditFields = {
        tenantId,
        actorUid: caller.uid,
        actorEmail: clampServerStr(caller.email, 200),
        actorName,
        action: 'EMPLOYEE_PASSWORD_RESET',
        entityType: 'employee',
        entityId: employeeId,
        summary: clampServerStr(`Triggered password reset email for ${String(empDoc.fullName || staffEmail)}.`, 400),
      };
      await commitFirestoreBatchAsUser(
        [
          { docPath: `tenants/${tenantId}/auditLogs/${logId}`, fields: auditFields, serverTimestampFields: ['createdAt'] },
          { docPath: `auditLogs/${logId}`, fields: auditFields, serverTimestampFields: ['createdAt'] },
        ],
        caller.token
      ).catch(() => {});

      res.json({
        success: true,
        message: `Password reset link sent to ${maskEmailForUi(staffEmail)}.`,
      });
    } catch (err) {
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({
          success: false,
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: err.firestoreDetail,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to send password reset email.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'RESET_PASSWORD_ERROR', error: msg });
    }
  });

  // 3. Per-Shop & Combined Multi-Shop Subscription Payment Submission (Atomic Allocation + Duplicate Prevention)
  app.post('/api/owner/subscriptions/submit-combined', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ success: false, errorCode: 'EMAIL_UNVERIFIED', error: 'Verify your email before submitting subscription payments.' });
        return;
      }

      const body = (req.body ?? {}) as {
        allocations?: Array<{
          tenantId?: string;
          tenantName?: string;
          planId?: string;
          planName?: string;
          amount?: number;
          discountAmount?: number;
          currency?: string;
        }>;
        paymentMethod?: string;
        transactionReference?: string;
        proofUrl?: string;
      };

      const rawAllocations = Array.isArray(body.allocations) ? body.allocations : [];
      const paymentMethod = clampServerStr(body.paymentMethod, 32);
      const transactionReference = clampServerStr(body.transactionReference, 120);
      const proofUrl = clampServerStr(body.proofUrl, 200_000);

      if (rawAllocations.length === 0 || rawAllocations.length > 50) {
        res.status(400).json({ success: false, errorCode: 'INVALID_ALLOCATIONS', error: 'Select between 1 and 50 shops to pay for.' });
        return;
      }
      if (!['mobile_money', 'bank_transfer', 'card', 'cash', 'other'].includes(paymentMethod)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PAYMENT_METHOD', error: 'Select a valid payment method.' });
        return;
      }
      if (transactionReference.length < 3) {
        res.status(400).json({ success: false, errorCode: 'INVALID_REFERENCE', error: 'Enter a valid transaction reference (at least 3 characters).' });
        return;
      }

      const seenTenants = new Set<string>();
      for (const a of rawAllocations) {
        const tid = clampServerStr(a.tenantId, 128);
        const pid = clampServerStr(a.planId, 128);
        if (!VALID_ID_REGEX.test(tid) || !VALID_ID_REGEX.test(pid)) {
          res.status(400).json({ success: false, errorCode: 'INVALID_ALLOCATION_ITEM', error: 'Each selected shop must have a valid shop ID and package ID.' });
          return;
        }
        if (seenTenants.has(tid)) {
          res.status(400).json({ success: false, errorCode: 'DUPLICATE_SHOP_IN_BATCH', error: 'Each shop can only appear once in a single payment submission.' });
          return;
        }
        seenTenants.add(tid);
      }

      const adminDiag = await evaluateSuperAdminCaller(caller);
      const isAdminCaller = adminDiag.isSystemAdmin;

      // Load active plans (filtered by isActive == true to satisfy subscriptionPlans security rules for Shop Owners) & verify every shop
      const [planDocs, tenantDocs] = await Promise.all([
        runFirestoreStructuredQueryAsUser(
          'subscriptionPlans',
          {
            fieldFilter: {
              field: { fieldPath: 'isActive' },
              op: 'EQUAL',
              value: { booleanValue: true },
            },
          },
          caller.token,
          100
        ),
        Promise.all(rawAllocations.map((a) => fetchFirestoreDocAsUser(`tenants/${clampServerStr(a.tenantId, 128)}`, caller.token))),
      ]);

      const planMap = new Map<string, Record<string, unknown>>();
      for (const p of planDocs) {
        if (typeof p.id === 'string') planMap.set(p.id, p);
      }

      const verifiedAllocations: Array<{
        tenantId: string;
        tenantName: string;
        planId: string;
        planName: string;
        amount: number;
        discountAmount: number;
        currency: string;
      }> = [];

      for (let i = 0; i < rawAllocations.length; i++) {
        const reqItem = rawAllocations[i];
        const tid = clampServerStr(reqItem.tenantId, 128);
        const pid = clampServerStr(reqItem.planId, 128);
        const tDoc = tenantDocs[i];
        if (!tDoc) {
          res.status(404).json({ success: false, errorCode: 'SHOP_NOT_FOUND', error: `Shop ${tid} was not found.` });
          return;
        }
        if (!isAdminCaller && tDoc.ownerId !== caller.uid) {
          res.status(403).json({
            success: false,
            errorCode: 'OWNERSHIP_REQUIRED',
            error: `You are not authorized to submit subscription payments for ${String(tDoc.name || tid)}.`,
          });
          return;
        }
        const planDoc = planMap.get(pid);
        if (!planDoc || planDoc.isActive === false) {
          res.status(400).json({ success: false, errorCode: 'PLAN_NOT_FOUND', error: `Subscription package ${pid} is not active.` });
          return;
        }

        const basePrice = Math.max(0, Number(planDoc.price ?? 0) || 0);
        const authorizedDiscount = Math.max(0, Number(tDoc.subscriptionDiscountAmount ?? 0) || 0);
        const priceOverride =
          typeof tDoc.subscriptionPriceOverride === 'number' && tDoc.subscriptionPriceOverride > 0
            ? tDoc.subscriptionPriceOverride
            : undefined;
        const authoritativeNet = Math.max(0, (priceOverride ?? basePrice) - authorizedDiscount);

        verifiedAllocations.push({
          tenantId: tid,
          tenantName: clampServerStr(tDoc.name || reqItem.tenantName || tid, 120),
          planId: pid,
          planName: clampServerStr(planDoc.name || reqItem.planName || 'Subscription', 80),
          amount: authoritativeNet,
          discountAmount: authorizedDiscount,
          currency: clampServerStr(planDoc.currency || reqItem.currency || 'TZS', 10) || 'TZS',
        });
      }

      // Duplicate transaction reference prevention across caller's payments
      const normRef = transactionReference.toLowerCase();
      try {
        const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents:runQuery`;
        const qResp = await fetch(queryUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${caller.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'subscriptionPayments' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'submittedByUid' },
                  op: 'EQUAL',
                  value: { stringValue: caller.uid },
                },
              },
              limit: 200,
            },
          }),
        });
        if (qResp.ok) {
          const rows = (await qResp.json()) as Array<{ document?: { name?: string; fields?: Record<string, Record<string, unknown>> } }>;
          for (const r of rows) {
            if (!r.document) continue;
            const parsed = parseFirestoreDoc(r.document);
            const existingRef = String(parsed.transactionReference || '').trim().toLowerCase();
            const existingStatus = String(parsed.status || '');
            if (existingRef === normRef && (existingStatus === 'pending' || existingStatus === 'approved')) {
              res.status(409).json({
                success: false,
                errorCode: 'DUPLICATE_TRANSACTION_REFERENCE',
                error: `Transaction reference "${transactionReference}" has already been submitted (${existingStatus}). Please use a unique payment reference.`,
              });
              return;
            }
          }
        }
      } catch {
        // Continue if query unavailable; client-side also guards duplicates
      }

      const combinedBatchId = makeMultiShopId('batch');
      const combinedTotalAmount = verifiedAllocations.reduce((s, a) => s + a.amount, 0);
      const paymentScope = verifiedAllocations.length > 1 ? 'combined_multi_shop' : 'single_shop';
      const paymentIds: string[] = [];
      const writes: FirestoreBatchWriteSpec[] = [];
      const actorName = clampServerStr(caller.email.split('@')[0] || 'Shop Owner', 120) || 'Shop Owner';

      for (const alloc of verifiedAllocations) {
        const payId = makeMultiShopId('pay');
        paymentIds.push(payId);
        const payFields: Record<string, unknown> = {
          tenantId: alloc.tenantId,
          tenantName: alloc.tenantName,
          planId: alloc.planId,
          planName: alloc.planName,
          amount: alloc.amount,
          currency: alloc.currency,
          paymentMethod,
          transactionReference,
          submittedByUid: caller.uid,
          status: 'pending',
          adminNotes: '',
          reviewedByUid: '',
          paymentScope,
          combinedBatchId,
          combinedTotalAmount,
          combinedShopCount: verifiedAllocations.length,
          discountAmount: alloc.discountAmount,
        };
        if (proofUrl) payFields.proofUrl = proofUrl;

        writes.push({
          docPath: `subscriptionPayments/${payId}`,
          fields: payFields,
          serverTimestampFields: ['createdAt', 'updatedAt'],
          mustNotExist: true,
        });

        const logId = makeMultiShopId('log');
        const auditFields = {
          tenantId: alloc.tenantId,
          actorUid: caller.uid,
          actorEmail: clampServerStr(caller.email, 200),
          actorName,
          action: paymentScope === 'combined_multi_shop' ? 'COMBINED_SUBSCRIPTION_PAYMENT_SUBMITTED' : 'SUBSCRIPTION_PAYMENT_SUBMITTED',
          entityType: 'subscriptionPayment',
          entityId: payId,
          summary: clampServerStr(
            `Submitted ${paymentScope === 'combined_multi_shop' ? `combined (${verifiedAllocations.length} shops)` : 'individual'} subscription payment for ${alloc.tenantName}: ${alloc.planName} (${alloc.currency} ${alloc.amount.toLocaleString()}) Ref: ${transactionReference}`,
            400
          ),
          newValue: `${alloc.currency} ${alloc.amount}`,
        };
        writes.push({
          docPath: `tenants/${alloc.tenantId}/auditLogs/${logId}`,
          fields: auditFields,
          serverTimestampFields: ['createdAt'],
        });
        writes.push({
          docPath: `auditLogs/${logId}`,
          fields: auditFields,
          serverTimestampFields: ['createdAt'],
        });
      }

      await commitFirestoreBatchAsUser(writes, caller.token);

      res.json({
        success: true,
        combinedBatchId,
        paymentIds,
        combinedTotalAmount,
        paymentScope,
      });
    } catch (err) {
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to submit subscription payment.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'COMBINED_PAYMENT_ERROR', error: msg });
    }
  });

  // 4. Super Admin Batch Review for Combined Multi-Shop Subscription Payments
  app.post('/api/admin/subscriptions/review-combined', async (req: Request, res: Response) => {
    try {
      const admin = await requireSuperAdmin(req);
      const body = (req.body ?? {}) as {
        paymentIds?: string[];
        decision?: 'approved' | 'rejected';
        adminNotes?: string;
      };

      const rawIds = Array.isArray(body.paymentIds)
        ? Array.from(new Set(body.paymentIds.map((id) => clampServerStr(id, 128)).filter((id) => VALID_ID_REGEX.test(id))))
        : [];
      const decision = body.decision;
      const adminNotes = clampServerStr(body.adminNotes, 400);

      if (rawIds.length === 0 || rawIds.length > 50) {
        res.status(400).json({ success: false, errorCode: 'INVALID_PAYMENT_IDS', error: 'Provide between 1 and 50 valid payment IDs.' });
        return;
      }
      if (decision !== 'approved' && decision !== 'rejected') {
        res.status(400).json({ success: false, errorCode: 'INVALID_DECISION', error: 'Decision must be "approved" or "rejected".' });
        return;
      }

      const [paymentDocs, planDocs] = await Promise.all([
        Promise.all(rawIds.map((id) => fetchFirestoreDocAsUser(`subscriptionPayments/${id}`, admin.token))),
        fetchFirestoreCollectionAsUser('subscriptionPlans', admin.token, 100),
      ]);

      const planMap = new Map<string, Record<string, unknown>>();
      for (const p of planDocs) {
        if (typeof p.id === 'string') planMap.set(p.id, p);
      }

      const writes: FirestoreBatchWriteSpec[] = [];
      let processedCount = 0;
      let skippedCount = 0;
      const now = new Date();
      const adminName = clampServerStr(admin.email.split('@')[0] || 'System Admin', 120) || 'System Admin';

      for (let i = 0; i < rawIds.length; i++) {
        const payId = rawIds[i];
        const payDoc = paymentDocs[i];
        if (!payDoc || payDoc.status !== 'pending') {
          skippedCount += 1;
          continue;
        }

        const tenantId = clampServerStr(payDoc.tenantId, 128);
        const tenantName = clampServerStr(payDoc.tenantName || tenantId, 120);
        const planId = clampServerStr(payDoc.planId, 128);
        const planName = clampServerStr(payDoc.planName || 'Subscription', 80);
        const txRef = clampServerStr(payDoc.transactionReference, 120);

        writes.push({
          docPath: `subscriptionPayments/${payId}`,
          fields: {
            status: decision,
            adminNotes: adminNotes || (decision === 'approved' ? 'Approved in combined multi-shop batch' : 'Rejected by System Admin'),
            reviewedByUid: admin.uid,
          },
          updateMaskFields: ['status', 'adminNotes', 'reviewedByUid', 'updatedAt'],
          serverTimestampFields: ['updatedAt'],
        });

        const notifId = makeMultiShopId('notif');
        const logId = makeMultiShopId('log');

        if (decision === 'approved') {
          const tDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, admin.token);
          if (!tDoc) {
            skippedCount += 1;
            continue;
          }
          const planDoc = planMap.get(planId);
          const durationDays = Math.max(1, Math.min(3650, Math.round(Number(planDoc?.durationDays ?? 30) || 30)));
          const rawPrevStart = typeof tDoc.subscriptionStartAt === 'string' && tDoc.subscriptionStartAt ? new Date(tDoc.subscriptionStartAt) : now;
          const rawPrevExp = typeof tDoc.subscriptionExpiresAt === 'string' && tDoc.subscriptionExpiresAt ? new Date(tDoc.subscriptionExpiresAt) : now;
          const prevStart = Number.isFinite(rawPrevStart.getTime()) ? rawPrevStart : now;
          const prevExp = Number.isFinite(rawPrevExp.getTime()) && rawPrevExp.getTime() >= prevStart.getTime() ? rawPrevExp : prevStart;
          const baseStartMs = Math.max(now.getTime(), prevExp.getTime());
          const newExpDate = new Date(baseStartMs + durationDays * 86_400_000);
          const candidateStart = baseStartMs > now.getTime() ? prevStart : now;
          const newStartDate = candidateStart.getTime() <= newExpDate.getTime() ? candidateStart : now;

          writes.push({
            docPath: `tenants/${tenantId}`,
            fields: {
              subscriptionStatus: 'active',
              subscriptionPlanId: planId,
              subscriptionPlanName: planName,
              subscriptionStartAt: newStartDate,
              subscriptionExpiresAt: newExpDate,
              nextPaymentDueAt: newExpDate,
            },
            updateMaskFields: [
              'subscriptionStatus',
              'subscriptionPlanId',
              'subscriptionPlanName',
              'subscriptionStartAt',
              'subscriptionExpiresAt',
              'nextPaymentDueAt',
              'updatedAt',
            ],
            serverTimestampFields: ['updatedAt'],
          });

          const histId = makeMultiShopId('subhist');
          writes.push({
            docPath: `subscriptionHistory/${histId}`,
            fields: {
              tenantId,
              tenantName,
              actionType: 'payment_approval',
              previousPlanId: clampServerStr(tDoc.subscriptionPlanId || '', 128),
              previousPlanName: clampServerStr(tDoc.subscriptionPlanName || 'Free Trial', 80),
              newPlanId: planId,
              newPlanName: planName,
              previousStatus: ['trial', 'active', 'expired', 'suspended'].includes(String(tDoc.subscriptionStatus))
                ? String(tDoc.subscriptionStatus)
                : 'trial',
              newStatus: 'active',
              previousStartAt: prevStart,
              previousExpiresAt: prevExp,
              newStartAt: newStartDate,
              newExpiresAt: newExpDate,
              newNextPaymentDueAt: newExpDate,
              durationDays,
              paymentId: payId,
              transactionReference: txRef,
              adminUid: admin.uid,
              adminEmail: clampServerStr(admin.email, 200),
              adminName,
              reason: clampServerStr(adminNotes || `Approved payment ${txRef} (${planName})`, 500),
            },
            serverTimestampFields: ['createdAt'],
          });

          writes.push({
            docPath: `platformNotifications/${notifId}`,
            fields: {
              title: clampServerStr(`Subscription Activated — ${tenantName}`, 140),
              message: clampServerStr(
                `Your ${planName} subscription for ${tenantName} has been approved (Ref: ${txRef}). Active until ${newExpDate.toISOString().slice(0, 10)}.`,
                800
              ),
              targetTenantId: tenantId,
              severity: 'info',
              createdBy: admin.uid,
            },
            serverTimestampFields: ['createdAt'],
          });
        } else {
          writes.push({
            docPath: `platformNotifications/${notifId}`,
            fields: {
              title: clampServerStr(`Subscription Payment Rejected — ${tenantName}`, 140),
              message: clampServerStr(
                `Your payment submission (Ref: ${txRef}) for ${tenantName} was rejected. ${adminNotes || 'Please verify your receipt and resubmit.'}`,
                800
              ),
              targetTenantId: tenantId,
              severity: 'warning',
              createdBy: admin.uid,
            },
            serverTimestampFields: ['createdAt'],
          });
        }

        const auditFields = {
          tenantId,
          actorUid: admin.uid,
          actorEmail: clampServerStr(admin.email, 200),
          actorName: adminName,
          action: decision === 'approved' ? 'ADMIN_COMBINED_SUBSCRIPTION_APPROVED' : 'ADMIN_COMBINED_SUBSCRIPTION_REJECTED',
          entityType: 'subscriptionPayment',
          entityId: payId,
          summary: clampServerStr(
            `System Admin ${decision} subscription payment for ${tenantName} (${planName}, Ref: ${txRef}). ${adminNotes}`,
            400
          ),
          newValue: decision,
        };
        writes.push({
          docPath: `tenants/${tenantId}/auditLogs/${logId}`,
          fields: auditFields,
          serverTimestampFields: ['createdAt'],
        });
        writes.push({
          docPath: `auditLogs/${logId}`,
          fields: auditFields,
          serverTimestampFields: ['createdAt'],
        });

        processedCount += 1;
      }

      if (writes.length > 0) {
        await commitFirestoreBatchAsUser(writes, admin.token);
      }

      res.json({ success: true, processedCount, skippedCount });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Batch review failed.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(400).json({ success: false, errorCode: 'ADMIN_BATCH_REVIEW_ERROR', error: msg });
    }
  });

  // =========================================================================
  // SUPER ADMIN COMMUNICATION CENTER APIs (VERIFIED SUPER ADMIN ONLY)
  // =========================================================================

  app.get('/api/admin/communication/recipients', async (req: Request, res: Response) => {
    try {
      const admin = await requireSuperAdmin(req);
      const filterTenantId = typeof req.query.tenantId === 'string' && VALID_ID_REGEX.test(req.query.tenantId.trim())
        ? req.query.tenantId.trim()
        : '';

      const [tenants, users, platSettings] = await Promise.all([
        fetchFirestoreCollectionAllAsUser('tenants', admin.token, 200, 600),
        fetchFirestoreCollectionAllAsUser('users', admin.token, 300, 1500),
        fetchFirestoreDocAsUser('platformSettings/default', admin.token).catch(() => null),
      ]);

      const userByUid = new Map<string, Record<string, unknown>>();
      const userByEmail = new Map<string, Record<string, unknown>>();
      for (const u of users) {
        const uid = String(u.id || u.uid || '').trim();
        const emailLower = String(u.email || '').trim().toLowerCase();
        if (uid) userByUid.set(uid, u);
        if (emailLower) userByEmail.set(emailLower, u);
      }

      const pickFirstPhone = (...candidates: unknown[]): string => {
        for (const c of candidates) {
          const s = String(c ?? '').trim();
          if (s.length >= 7) return s;
        }
        return '';
      };

      const tenantNameMap = new Map<string, string>();
      const shops = tenants
        .map((t) => {
          const id = String(t.id || '').trim();
          const name = String(t.name || 'Unnamed Shop').trim();
          if (id) tenantNameMap.set(id, name);
          return {
            id,
            name,
            ownerId: String(t.ownerId || '').trim(),
            ownerName: String(t.ownerName || '').trim(),
            phone: pickFirstPhone(t.phone, t.whatsappPhone, t.ownerPhone),
            email: String(t.email || '').trim(),
            region: String(t.region || '').trim(),
            district: String(t.district || '').trim(),
            subscriptionStatus: String(t.subscriptionStatus || 'trial'),
            businessType: String(t.businessType || 'pharmacy'),
          };
        })
        .filter((s) => Boolean(s.id));

      // 1. Build Shop Owners list (combine tenant owner contact + user profile contact)
      const shopOwners: Array<{
        key: string;
        name: string;
        phone: string;
        normalizedPhone: string;
        email: string;
        role: 'shop_owner';
        tenantId: string;
        tenantName: string;
        uid: string;
        groupLabel: string;
      }> = [];

      for (const s of shops) {
        if (filterTenantId && s.id !== filterTenantId) continue;
        const ownerUser =
          (s.ownerId ? userByUid.get(s.ownerId) : undefined) ||
          (s.email ? userByEmail.get(s.email.toLowerCase()) : undefined);
        const rawPhone = pickFirstPhone(ownerUser?.phone, ownerUser?.phoneNumber, s.phone);
        const phoneCheck = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
        const ownerEmail = String(ownerUser?.email || s.email || '').trim();
        const ownerName = String(ownerUser?.displayName || ownerUser?.fullName || s.ownerName || s.name).trim();
        shopOwners.push({
          key: `owner:${s.id}:${s.ownerId || ownerEmail || rawPhone || s.name}`,
          name: ownerName,
          phone: rawPhone,
          normalizedPhone: phoneCheck?.valid ? phoneCheck.normalized : '',
          email: ownerEmail,
          role: 'shop_owner',
          tenantId: s.id,
          tenantName: s.name,
          uid: s.ownerId || String(ownerUser?.id || ownerUser?.uid || ''),
          groupLabel: [s.region, s.district].filter(Boolean).join(' · ') || s.businessType || 'Shop Owner',
        });
      }

      // 2. Build All Registered Users list
      const allUsers = users
        .map((u) => {
          const uid = String(u.id || u.uid || '').trim();
          const tid = String(u.tenantId || '').trim();
          const authIds = Array.isArray(u.authorizedTenantIds)
            ? u.authorizedTenantIds.map((x) => String(x || '').trim()).filter(Boolean)
            : [];
          if (filterTenantId && tid !== filterTenantId && !authIds.includes(filterTenantId)) return null;
          const matchingShop = tid ? shops.find((s) => s.id === tid) : shops.find((s) => s.ownerId === uid);
          const rawPhone = pickFirstPhone(u.phone, u.phoneNumber, matchingShop?.phone);
          const phoneCheck = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
          const roleRaw = String(u.role || 'user').trim();
          const mappedRole =
            roleRaw === 'shop_owner'
              ? 'shop_owner'
              : roleRaw === 'shop_staff'
                ? 'staff'
                : roleRaw === 'customer'
                  ? 'customer'
                  : 'user';
          const effectiveTid = tid || matchingShop?.id || '';
          return {
            key: `user:${uid}`,
            name: String(u.displayName || u.fullName || u.email || 'Registered User').trim(),
            phone: rawPhone,
            normalizedPhone: phoneCheck?.valid ? phoneCheck.normalized : '',
            email: String(u.email || '').trim(),
            role: mappedRole,
            tenantId: effectiveTid,
            tenantName: effectiveTid ? tenantNameMap.get(effectiveTid) || effectiveTid : 'Platform User',
            uid,
            groupLabel: roleRaw,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      // 3. Fetch Staff Members and Customers across shops in controlled batches with full pagination
      const targetShops = filterTenantId
        ? shops.filter((s) => s.id === filterTenantId)
        : shops.slice(0, 120);

      const staffMembers: Array<{
        key: string;
        name: string;
        phone: string;
        normalizedPhone: string;
        email: string;
        role: 'staff';
        tenantId: string;
        tenantName: string;
        uid: string;
        groupLabel: string;
      }> = [];

      const customers: Array<{
        key: string;
        name: string;
        phone: string;
        normalizedPhone: string;
        email: string;
        role: 'customer';
        tenantId: string;
        tenantName: string;
        uid: string;
        groupLabel: string;
      }> = [];

      const shopBatches = chunkArray(targetShops, 8);
      for (const batch of shopBatches) {
        const results = await Promise.all(
          batch.map(async (shop) => {
            const [emps, custs] = await Promise.all([
              fetchFirestoreCollectionAllAsUser(`tenants/${shop.id}/employees`, admin.token, 100, 250).catch(() => []),
              fetchFirestoreCollectionAllAsUser(`tenants/${shop.id}/customers`, admin.token, 200, 500).catch(() => []),
            ]);
            return { shop, emps, custs };
          })
        );

        for (const { shop, emps, custs } of results) {
          for (const e of emps) {
            if (e.isActive === false) continue;
            const empId = String(e.id || '').trim();
            const empUid = String(e.userId || e.uid || empId).trim();
            const empEmail = String(e.email || '').trim();
            const linkedUser =
              (empUid ? userByUid.get(empUid) : undefined) ||
              (empEmail ? userByEmail.get(empEmail.toLowerCase()) : undefined);
            const rawPhone = pickFirstPhone(e.phone, e.whatsappPhone, linkedUser?.phone, linkedUser?.phoneNumber);
            const phoneCheck = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
            staffMembers.push({
              key: `staff:${shop.id}:${empId}`,
              name: String(e.fullName || e.name || linkedUser?.displayName || empEmail || 'Staff Member').trim(),
              phone: rawPhone,
              normalizedPhone: phoneCheck?.valid ? phoneCheck.normalized : '',
              email: empEmail || String(linkedUser?.email || '').trim(),
              role: 'staff',
              tenantId: shop.id,
              tenantName: shop.name,
              uid: empUid,
              groupLabel: String(e.customRoleName || e.role || e.position || 'Staff').trim(),
            });
          }

          for (const c of custs) {
            const custId = String(c.id || '').trim();
            const rawPhone = pickFirstPhone(c.phone, c.whatsappPhone, c.altPhone, c.mobile);
            const phoneCheck = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
            const groupLabel = String(c.customerGroup || c.customerType || c.category || c.segment || shop.name).trim();
            customers.push({
              key: `cust:${shop.id}:${custId}`,
              name: String(c.fullName || c.name || 'Customer').trim(),
              phone: rawPhone,
              normalizedPhone: phoneCheck?.valid ? phoneCheck.normalized : '',
              email: String(c.email || '').trim(),
              role: 'customer',
              tenantId: shop.id,
              tenantName: shop.name,
              uid: '',
              groupLabel,
            });
          }
        }
      }

      const hasServerEnvToken = Boolean(process.env.PLATFORM_NEXTSMS_API_TOKEN);
      const smsGateway = {
        configured: Boolean(platSettings?.platformSmsHasToken) || hasServerEnvToken,
        enabled: Boolean(platSettings?.platformSmsEnabled) || hasServerEnvToken,
        senderId: String(platSettings?.platformSmsSenderId || '').trim(),
        balance: String(platSettings?.platformSmsBalance || '').trim(),
      };

      res.json({
        success: true,
        shops,
        shopOwners,
        staffMembers,
        customers,
        allUsers,
        smsGateway,
        meta: {
          totalShopsIndexed: targetShops.length,
          totalShopsInDatabase: shops.length,
          fetchedAtIso: new Date().toISOString(),
        },
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to load communication recipients.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'ADMIN_COMM_RECIPIENTS_ERROR', error: msg });
    }
  });

  // =========================================================================
  // SUPER ADMIN COMMUNICATION BROADCAST, PER-RECIPIENT TRACKING, DLR & RETRY
  // =========================================================================

  const commBroadcastInFlight = new Set<string>();
  const commBroadcastIdemCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();
  const commRetryInFlight = new Set<string>();
  const commRetryIdemCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

  const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  function pruneIdemMap(map: Map<string, { expiresAt: number; payload: Record<string, unknown> }>) {
    const now = Date.now();
    if (map.size > 200) {
      for (const [k, v] of map.entries()) {
        if (v.expiresAt <= now) map.delete(k);
      }
    }
  }

  function makeRecipientDocId(index: number, normalizedPhone: string, rawSeed: string): string {
    const safePhone = normalizedPhone.replace(/[^0-9]/g, '').slice(-15);
    if (safePhone) {
      return `rcpt_${String(index).padStart(4, '0')}_${safePhone}`.slice(0, 100);
    }
    const hash = crypto.createHash('sha1').update(`${index}:${rawSeed}`).digest('hex').slice(0, 12);
    return `rcpt_${String(index).padStart(4, '0')}_${hash}`;
  }

  async function resolvePlatformNextSmsConfig(
    idToken: string
  ): Promise<{ token: string; senderId: string }> {
    const platSettings = (await fetchFirestoreDocAsUser('platformSettings/default', idToken).catch(() => null)) || {};
    let nextSmsToken = process.env.PLATFORM_NEXTSMS_API_TOKEN || '';
    if (!nextSmsToken) {
      const secretDoc = await fetchFirestoreDocAsUser('platformSecrets/nextsms', idToken).catch(() => null);
      if (secretDoc) {
        nextSmsToken = decryptSecret(secretDoc);
      }
    }
    const nextSmsSenderId = String(
      platSettings.platformSmsSenderId || process.env.PLATFORM_NEXTSMS_SENDER_ID || ''
    ).trim();
    return { token: nextSmsToken, senderId: nextSmsSenderId };
  }

  interface CommRecipientRecord {
    id: string;
    logId: string;
    recipientName: string;
    phone: string;
    normalizedPhone: string;
    tenantId: string;
    tenantName: string;
    role: string;
    channel: 'sms';
    status: SmsRecipientDeliveryStatus;
    httpStatus: number;
    providerMessageId: string;
    providerReference: string;
    providerGroupName: string;
    providerStatusName: string;
    providerMessage: string;
    failureCategory: SmsFailureCategory;
    failureReason: string;
    rawResponseSnippet: string;
    attemptCount: number;
    lastAttemptAtIso: string;
    deliveredAtIso: string;
  }

  const FAILURE_CATEGORY_LABELS: Record<SmsFailureCategory, string> = {
    none: 'No Error',
    invalid_phone: 'Invalid Phone Number',
    sender_id: 'Sender ID Rejected',
    insufficient_balance: 'Insufficient NextSMS Balance',
    auth_error: 'NextSMS Auth Error',
    rate_limited: 'Gateway Rate Limit',
    network_delivery: 'Network/Carrier Delivery Failure',
    provider_server_error: 'NextSMS Server Error',
    unexpected_html_response: 'Unexpected HTML Response',
    api_rejection: 'NextSMS API Rejection',
    timeout: 'Provider Timeout',
    network_error: 'Network Connection Error',
  };

  function computeCommAggregateFromRecipients(
    recipients: CommRecipientRecord[],
    inAppDeliveredCount: number,
    inAppFailedCount: number
  ): {
    deliveredCount: number;
    acceptedCount: number;
    sentCount: number;
    pendingCount: number;
    rejectedCount: number;
    failedCount: number;
    status: 'delivered' | 'accepted' | 'sent' | 'partial' | 'failed' | 'pending';
    errorSummary: string;
  } {
    let deliveredCount = 0;
    let acceptedCount = 0;
    let pendingCount = 0;
    let rejectedCount = 0;
    let failedCount = 0;
    const categoryBuckets = new Map<string, { count: number; sampleReason: string }>();

    for (const r of recipients) {
      if (r.status === 'delivered') deliveredCount += 1;
      else if (r.status === 'accepted') acceptedCount += 1;
      else if (r.status === 'pending') pendingCount += 1;
      else if (r.status === 'rejected') rejectedCount += 1;
      else failedCount += 1;

      if (r.status === 'failed' || r.status === 'rejected') {
        const cat = r.failureCategory && r.failureCategory !== 'none' ? r.failureCategory : 'api_rejection';
        const httpLabel = r.httpStatus > 0 ? `HTTP ${r.httpStatus}` : '';
        const bucketKey = `${FAILURE_CATEGORY_LABELS[cat] || cat}${httpLabel ? ` (${httpLabel})` : ''}`;
        const existing = categoryBuckets.get(bucketKey);
        if (existing) {
          existing.count += 1;
        } else {
          categoryBuckets.set(bucketKey, {
            count: 1,
            sampleReason: (r.failureReason || r.providerMessage || 'Delivery failed').slice(0, 180),
          });
        }
      }
    }

    const totalSms = recipients.length;
    const totalUnsuccessful = failedCount + rejectedCount + inAppFailedCount;
    const totalProgressed = deliveredCount + acceptedCount + pendingCount + inAppDeliveredCount;

    let status: 'delivered' | 'accepted' | 'sent' | 'partial' | 'failed' | 'pending' = 'pending';
    if (totalUnsuccessful > 0 && totalProgressed === 0) {
      status = 'failed';
    } else if (totalUnsuccessful > 0 && totalProgressed > 0) {
      status = 'partial';
    } else if (totalSms > 0) {
      if (deliveredCount === totalSms) {
        status = 'delivered';
      } else if (acceptedCount > 0 || deliveredCount > 0) {
        status = 'accepted';
      } else {
        status = 'pending';
      }
    } else if (inAppDeliveredCount > 0) {
      status = 'delivered';
    }

    const summaryParts: string[] = [];
    for (const [label, info] of categoryBuckets.entries()) {
      summaryParts.push(`${label} ×${info.count}: ${info.sampleReason}`);
    }
    if (inAppFailedCount > 0) {
      summaryParts.push(`In-App notification write failed ×${inAppFailedCount}`);
    }
    const errorSummary = clampServerStr(summaryParts.join(' | '), 780);

    return {
      deliveredCount,
      acceptedCount,
      sentCount: acceptedCount,
      pendingCount,
      rejectedCount,
      failedCount,
      status,
      errorSummary,
    };
  }

  function parseStoredRecipientDoc(doc: Record<string, unknown>, logId: string): CommRecipientRecord {
    const rawStatus = String(doc.status || 'failed');
    const status: SmsRecipientDeliveryStatus =
      rawStatus === 'delivered' ||
      rawStatus === 'accepted' ||
      rawStatus === 'pending' ||
      rawStatus === 'rejected' ||
      rawStatus === 'failed'
        ? rawStatus
        : 'failed';
    const rawCat = String(doc.failureCategory || 'none') as SmsFailureCategory;
    const validCat: SmsFailureCategory = rawCat in FAILURE_CATEGORY_LABELS ? rawCat : 'none';
    return {
      id: String(doc.id || ''),
      logId: String(doc.logId || logId),
      recipientName: String(doc.recipientName || ''),
      phone: String(doc.phone || ''),
      normalizedPhone: String(doc.normalizedPhone || ''),
      tenantId: String(doc.tenantId || ''),
      tenantName: String(doc.tenantName || ''),
      role: String(doc.role || 'external'),
      channel: 'sms',
      status,
      httpStatus: Number(doc.httpStatus || 0),
      providerMessageId: String(doc.providerMessageId || ''),
      providerReference: String(doc.providerReference || ''),
      providerGroupName: String(doc.providerGroupName || ''),
      providerStatusName: String(doc.providerStatusName || ''),
      providerMessage: String(doc.providerMessage || ''),
      failureCategory: validCat,
      failureReason: String(doc.failureReason || ''),
      rawResponseSnippet: String(doc.rawResponseSnippet || ''),
      attemptCount: Math.max(1, Number(doc.attemptCount || 1)),
      lastAttemptAtIso: String(doc.lastAttemptAtIso || ''),
      deliveredAtIso: String(doc.deliveredAtIso || ''),
    };
  }

  app.post('/api/admin/communication/broadcast', async (req: Request, res: Response) => {
    let activeIdemKey = '';
    try {
      const admin = await requireSuperAdmin(req);
      const body = (req.body || {}) as {
        title?: unknown;
        message?: unknown;
        channel?: unknown;
        recipientMethod?: unknown;
        templateId?: unknown;
        templateName?: unknown;
        severity?: unknown;
        broadcastAllTenants?: unknown;
        recipients?: unknown;
        targetTenantIds?: unknown;
        idempotencyKey?: unknown;
      };

      const rawIdemKey =
        typeof body.idempotencyKey === 'string'
          ? body.idempotencyKey.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)
          : '';
      if (rawIdemKey) {
        pruneIdemMap(commBroadcastIdemCache);
        const scopedKey = `${admin.uid}:${rawIdemKey}`;
        const cached = commBroadcastIdemCache.get(scopedKey);
        if (cached && cached.expiresAt > Date.now()) {
          res.json({ ...cached.payload, deduplicated: true });
          return;
        }
        if (commBroadcastInFlight.has(scopedKey)) {
          res.status(409).json({
            success: false,
            errorCode: 'DUPLICATE_SUBMISSION_IN_PROGRESS',
            error: 'This broadcast is already being dispatched. Please wait to avoid duplicate SMS sends.',
          });
          return;
        }
        activeIdemKey = scopedKey;
        commBroadcastInFlight.add(scopedKey);
      }

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1200) : '';
      const channel = body.channel === 'sms' || body.channel === 'in_app' || body.channel === 'both' ? body.channel : null;
      const validMethods = new Set(Object.keys(RECIPIENT_METHOD_LABELS));
      const recipientMethod =
        typeof body.recipientMethod === 'string' && validMethods.has(body.recipientMethod)
          ? (body.recipientMethod as keyof typeof RECIPIENT_METHOD_LABELS)
          : 'custom_selection';
      const severity =
        body.severity === 'warning' || body.severity === 'urgent' ? body.severity : 'info';
      const templateId =
        typeof body.templateId === 'string' && VALID_ID_REGEX.test(body.templateId.trim())
          ? body.templateId.trim()
          : '';
      const templateName = typeof body.templateName === 'string' ? body.templateName.trim().slice(0, 120) : '';
      const broadcastAllTenants = Boolean(body.broadcastAllTenants);

      if (!title || title.length < 2) {
        res.status(400).json({ success: false, errorCode: 'INVALID_TITLE', error: 'Message title is required (at least 2 characters).' });
        return;
      }
      if (!message || message.length < 3) {
        res.status(400).json({ success: false, errorCode: 'INVALID_MESSAGE', error: 'Message content is required (at least 3 characters).' });
        return;
      }
      if (!channel) {
        res.status(400).json({ success: false, errorCode: 'INVALID_CHANNEL', error: 'Channel must be sms, in_app, or both.' });
        return;
      }

      const rawRecipients = Array.isArray(body.recipients) ? body.recipients.slice(0, 500) : [];
      const seenPhones = new Set<string>();
      const validSmsTargets: Array<{
        phone: string;
        rawPhone: string;
        name: string;
        tenantId: string;
        tenantName: string;
        role: string;
      }> = [];
      const invalidSmsTargets: Array<{
        rawPhone: string;
        name: string;
        tenantId: string;
        tenantName: string;
        role: string;
        reason: string;
      }> = [];
      const tenantIdSet = new Set<string>();
      const sampleLabels: string[] = [];

      for (const item of rawRecipients) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 80) : '';
        const tid = typeof rec.tenantId === 'string' ? rec.tenantId.trim() : '';
        const tenantName = typeof rec.tenantName === 'string' ? rec.tenantName.trim().slice(0, 100) : '';
        const role = typeof rec.role === 'string' ? rec.role.trim().slice(0, 32) : 'external';
        if (tid && VALID_ID_REGEX.test(tid)) {
          tenantIdSet.add(tid);
        }
        const rawPhone =
          typeof rec.normalizedPhone === 'string' && rec.normalizedPhone.trim()
            ? rec.normalizedPhone.trim()
            : typeof rec.phone === 'string'
              ? rec.phone.trim()
              : '';
        if (rawPhone) {
          const check = normalizeAndValidatePhone(rawPhone);
          if (check.valid) {
            if (!seenPhones.has(check.normalized)) {
              seenPhones.add(check.normalized);
              validSmsTargets.push({
                phone: check.normalized,
                rawPhone,
                name: name || check.normalized,
                tenantId: VALID_ID_REGEX.test(tid) ? tid : '',
                tenantName,
                role,
              });
              if (sampleLabels.length < 15) {
                sampleLabels.push(name ? `${name} (${check.normalized})` : check.normalized);
              }
            }
          } else {
            invalidSmsTargets.push({
              rawPhone: rawPhone.slice(0, 40),
              name: name || rawPhone.slice(0, 40),
              tenantId: VALID_ID_REGEX.test(tid) ? tid : '',
              tenantName,
              role,
              reason: check.reason || 'Invalid phone number format',
            });
          }
        } else if (name && sampleLabels.length < 15) {
          sampleLabels.push(name);
        }
      }

      if (Array.isArray(body.targetTenantIds)) {
        for (const t of body.targetTenantIds) {
          if (typeof t === 'string') {
            const clean = t.trim();
            if (clean && clean !== 'all' && VALID_ID_REGEX.test(clean)) {
              tenantIdSet.add(clean);
            }
          }
        }
      }

      const targetTenantIds = Array.from(tenantIdSet).slice(0, 200);
      const wantsSms = channel === 'sms' || channel === 'both';
      const wantsInApp = channel === 'in_app' || channel === 'both';

      if (wantsSms && validSmsTargets.length === 0 && invalidSmsTargets.length === 0 && !wantsInApp) {
        res.status(400).json({
          success: false,
          errorCode: 'NO_VALID_PHONES',
          error: 'No valid phone numbers found among the selected recipients.',
        });
        return;
      }
      if (wantsInApp && !broadcastAllTenants && targetTenantIds.length === 0 && !wantsSms) {
        res.status(400).json({
          success: false,
          errorCode: 'NO_TARGET_SHOPS',
          error: 'In-app notifications require at least one registered shop or All Users selection.',
        });
        return;
      }

      // Resolve platform NextSMS credentials strictly server-side if SMS channel selected
      let nextSmsToken = '';
      let nextSmsSenderId = '';
      if (wantsSms && validSmsTargets.length > 0) {
        const smsCfg = await resolvePlatformNextSmsConfig(admin.token);
        nextSmsToken = smsCfg.token;
        nextSmsSenderId = smsCfg.senderId;
        if (!nextSmsToken) {
          res.status(400).json({
            success: false,
            errorCode: 'SMS_NOT_CONFIGURED',
            error: 'Platform NextSMS API token is not configured. Configure it in Platform SMS settings before sending SMS.',
          });
          return;
        }
        if (!nextSmsSenderId) {
          res.status(400).json({
            success: false,
            errorCode: 'NO_SENDER_ID',
            error: 'Platform NextSMS Sender ID is not configured. Set an approved Sender ID in Platform SMS settings.',
          });
          return;
        }
      }

      const logId = makeMultiShopId('comm');
      const smsEstimate = estimateSmsSegments(message, wantsSms ? validSmsTargets.length : 0);
      const recipientRecords: CommRecipientRecord[] = [];
      let rcptIdx = 0;

      // Record any invalid phone numbers independently as failed (never silently dropped)
      if (wantsSms && invalidSmsTargets.length > 0) {
        const nowIso = new Date().toISOString();
        for (const inv of invalidSmsTargets) {
          const id = makeRecipientDocId(rcptIdx, '', `${inv.rawPhone}:${inv.name}`);
          rcptIdx += 1;
          recipientRecords.push({
            id,
            logId,
            recipientName: clampServerStr(inv.name, 100),
            phone: clampServerStr(inv.rawPhone, 40),
            normalizedPhone: '',
            tenantId: inv.tenantId,
            tenantName: clampServerStr(inv.tenantName, 100),
            role: clampServerStr(inv.role, 32),
            channel: 'sms',
            status: 'failed',
            httpStatus: 0,
            providerMessageId: '',
            providerReference: '',
            providerGroupName: 'VALIDATION_FAILED',
            providerStatusName: 'INVALID_PHONE_NUMBER',
            providerMessage: inv.reason,
            failureCategory: 'invalid_phone',
            failureReason: `Invalid phone number (${inv.rawPhone}): ${inv.reason}`,
            rawResponseSnippet: '',
            attemptCount: 1,
            lastAttemptAtIso: nowIso,
            deliveredAtIso: '',
          });
        }
      }

      // 1. Paced SMS dispatch via existing NextSMS v2/v1 integration (concurrency=2 + 180ms pacing to avoid gateway HTML throttling)
      if (wantsSms && validSmsTargets.length > 0) {
        const smsChunks = chunkArray(validSmsTargets, 2);
        for (let cIdx = 0; cIdx < smsChunks.length; cIdx += 1) {
          if (cIdx > 0) {
            await sleepMs(180);
          }
          const chunk = smsChunks[cIdx];
          const results = await Promise.all(
            chunk.map((target, tIdx) => {
              const ref = `${logId}_${cIdx}_${tIdx}`.slice(0, 64);
              return callNextSmsSendSingle(nextSmsToken, nextSmsSenderId, target.phone, message, ref).then((r) => ({
                target,
                ref,
                result: r,
              }));
            })
          );
          const attemptIso = new Date().toISOString();
          for (const { target, ref, result } of results) {
            const id = makeRecipientDocId(rcptIdx, target.phone, target.name);
            rcptIdx += 1;
            const status: SmsRecipientDeliveryStatus = result.providerStatus;
            recipientRecords.push({
              id,
              logId,
              recipientName: clampServerStr(target.name, 100),
              phone: clampServerStr(target.rawPhone || target.phone, 40),
              normalizedPhone: target.phone,
              tenantId: target.tenantId,
              tenantName: clampServerStr(target.tenantName, 100),
              role: clampServerStr(target.role, 32),
              channel: 'sms',
              status,
              httpStatus: result.httpStatus,
              providerMessageId: clampServerStr(result.messageId, 120),
              providerReference: clampServerStr(result.reference || ref, 64),
              providerGroupName: clampServerStr(result.providerGroupName, 64),
              providerStatusName: clampServerStr(result.providerStatusName, 96),
              providerMessage: clampServerStr(result.providerDescription || result.error || '', 320),
              failureCategory: result.failureCategory,
              failureReason: result.ok ? '' : clampServerStr(result.error || result.providerDescription || 'Delivery failed', 360),
              rawResponseSnippet: clampServerStr(result.rawResponseSnippet, 340),
              attemptCount: 1,
              lastAttemptAtIso: attemptIso,
              deliveredAtIso: status === 'delivered' ? attemptIso : '',
            });
          }
        }
      }

      // 2. Chunked / batched In-App Notification dispatch via existing platformNotifications collection
      let inAppTenantCount = 0;
      let inAppDeliveredCount = 0;
      let inAppFailedCount = 0;
      if (wantsInApp) {
        const notifTargets = broadcastAllTenants ? ['all'] : targetTenantIds;
        inAppTenantCount = notifTargets.length;
        const notifWrites: FirestoreBatchWriteSpec[] = notifTargets.map((tid) => ({
          docPath: `platformNotifications/${makeMultiShopId('ntf')}`,
          fields: {
            title: clampServerStr(title, 140),
            message: clampServerStr(message, 800),
            targetTenantId: tid,
            severity,
            createdBy: admin.uid,
          },
          serverTimestampFields: ['createdAt'],
        }));

        const writeChunks = chunkArray(notifWrites, 80);
        for (const chunk of writeChunks) {
          try {
            await commitFirestoreBatchAsUser(chunk, admin.token);
            inAppDeliveredCount += chunk.length;
          } catch {
            inAppFailedCount += chunk.length;
          }
        }
      }

      const agg = computeCommAggregateFromRecipients(recipientRecords, inAppDeliveredCount, inAppFailedCount);
      const totalRecipients = Math.max(
        recipientRecords.length,
        rawRecipients.length,
        broadcastAllTenants ? Math.max(1, targetTenantIds.length) : targetTenantIds.length
      );
      const adminName = clampServerStr(admin.email.split('@')[0] || 'Super Admin', 120) || 'Super Admin';

      // Persist parent Communication Log + Audit Log
      const auditId = makeMultiShopId('log');
      const persistWrites: FirestoreBatchWriteSpec[] = [
        {
          docPath: `platformCommLogs/${logId}`,
          fields: {
            title: clampServerStr(title, 140),
            message: clampServerStr(message, 1200),
            templateId: templateId || '',
            templateName: clampServerStr(templateName, 120),
            channel,
            recipientMethod,
            recipientMethodLabel: RECIPIENT_METHOD_LABELS[recipientMethod],
            totalRecipients,
            smsRecipientCount: wantsSms ? recipientRecords.length : 0,
            inAppTenantCount,
            inAppDeliveredCount,
            sentCount: agg.sentCount,
            acceptedCount: agg.acceptedCount,
            deliveredCount: agg.deliveredCount,
            pendingCount: agg.pendingCount,
            rejectedCount: agg.rejectedCount,
            failedCount: agg.failedCount,
            retryCount: 0,
            idempotencyKey: rawIdemKey,
            estimatedSmsSegments: smsEstimate.totalEstimatedUnits,
            status: agg.status,
            senderUid: admin.uid,
            senderEmail: clampServerStr(admin.email, 200),
            senderName: adminName,
            targetTenantIds: broadcastAllTenants ? ['all'] : targetTenantIds.slice(0, 50),
            recipientSamples: sampleLabels.slice(0, 15),
            errorSummary: agg.errorSummary,
          },
          serverTimestampFields: ['createdAt', 'updatedAt'],
        },
        {
          docPath: `auditLogs/${auditId}`,
          fields: {
            tenantId: '',
            actorUid: admin.uid,
            actorEmail: clampServerStr(admin.email, 200),
            actorName: adminName,
            action: 'SUPER_ADMIN_COMM_BROADCAST',
            entityType: 'platformCommLog',
            entityId: logId,
            summary: clampServerStr(
              `Super Admin sent ${channel.toUpperCase()} broadcast "${title}" to ${totalRecipients} recipient(s) (status=${agg.status}, delivered=${agg.deliveredCount}, accepted=${agg.acceptedCount}, rejected=${agg.rejectedCount}, failed=${agg.failedCount}, inApp=${inAppDeliveredCount}).`,
              400
            ),
            newValue: agg.status,
          },
          serverTimestampFields: ['createdAt'],
        },
      ];

      await commitFirestoreBatchAsUser(persistWrites, admin.token);

      // Persist individual recipient delivery logs under platformCommLogs/{logId}/recipients/{recipientId}
      if (recipientRecords.length > 0) {
        const rcptWrites: FirestoreBatchWriteSpec[] = recipientRecords.map((r) => ({
          docPath: `platformCommLogs/${logId}/recipients/${r.id}`,
          fields: {
            logId,
            recipientName: r.recipientName,
            phone: r.phone,
            normalizedPhone: r.normalizedPhone,
            tenantId: r.tenantId,
            tenantName: r.tenantName,
            role: r.role,
            channel: 'sms',
            status: r.status,
            httpStatus: r.httpStatus,
            providerMessageId: r.providerMessageId,
            providerReference: r.providerReference,
            providerGroupName: r.providerGroupName,
            providerStatusName: r.providerStatusName,
            providerMessage: r.providerMessage,
            failureCategory: r.failureCategory,
            failureReason: r.failureReason,
            rawResponseSnippet: r.rawResponseSnippet,
            attemptCount: r.attemptCount,
            lastAttemptAtIso: r.lastAttemptAtIso,
            deliveredAtIso: r.deliveredAtIso,
          },
          serverTimestampFields: ['createdAt', 'updatedAt'],
        }));
        for (const chunk of chunkArray(rcptWrites, 80)) {
          await commitFirestoreBatchAsUser(chunk, admin.token);
        }
      }

      const responsePayload: Record<string, unknown> = {
        success: agg.status !== 'failed',
        logId,
        status: agg.status,
        totalRecipients,
        smsRecipientCount: wantsSms ? recipientRecords.length : 0,
        inAppTenantCount,
        inAppDeliveredCount,
        sentCount: agg.sentCount,
        acceptedCount: agg.acceptedCount,
        deliveredCount: agg.deliveredCount,
        pendingCount: agg.pendingCount,
        rejectedCount: agg.rejectedCount,
        failedCount: agg.failedCount,
        retryCount: 0,
        estimatedSmsSegments: smsEstimate.totalEstimatedUnits,
        errorSummary: agg.errorSummary,
        recipients: recipientRecords,
      };

      if (activeIdemKey) {
        commBroadcastIdemCache.set(activeIdemKey, {
          expiresAt: Date.now() + 5 * 60_000,
          payload: responsePayload,
        });
      }

      res.json(responsePayload);
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Communication broadcast failed.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'ADMIN_COMM_BROADCAST_ERROR', error: msg });
    } finally {
      if (activeIdemKey) {
        commBroadcastInFlight.delete(activeIdemKey);
      }
    }
  });

  app.get('/api/admin/communication/broadcast/:logId/recipients', async (req: Request, res: Response) => {
    try {
      const admin = await requireSuperAdmin(req);
      const logId = String(req.params.logId || '').trim();
      if (!logId || !VALID_ID_REGEX.test(logId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_LOG_ID', error: 'Valid broadcast log ID is required.' });
        return;
      }
      const [logDoc, rawRecipients] = await Promise.all([
        fetchFirestoreDocAsUser(`platformCommLogs/${logId}`, admin.token),
        fetchFirestoreCollectionAllAsUser(`platformCommLogs/${logId}/recipients`, admin.token, 200, 600),
      ]);
      if (!logDoc) {
        res.status(404).json({ success: false, errorCode: 'LOG_NOT_FOUND', error: 'Broadcast log record not found.' });
        return;
      }
      const recipients = rawRecipients
        .map((d) => parseStoredRecipientDoc(d, logId))
        .sort((a, b) => a.id.localeCompare(b.id));
      res.json({
        success: true,
        log: logDoc,
        recipients,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to load individual recipient delivery logs.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'ADMIN_COMM_RECIPIENT_LOGS_ERROR', error: msg });
    }
  });

  app.post('/api/admin/communication/broadcast/:logId/retry-failed', async (req: Request, res: Response) => {
    let lockKey = '';
    let idemScopedKey = '';
    try {
      const admin = await requireSuperAdmin(req);
      const logId = String(req.params.logId || '').trim();
      if (!logId || !VALID_ID_REGEX.test(logId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_LOG_ID', error: 'Valid broadcast log ID is required.' });
        return;
      }

      const body = (req.body || {}) as {
        recipientIds?: unknown;
        idempotencyKey?: unknown;
      };
      const rawIdemKey =
        typeof body.idempotencyKey === 'string'
          ? body.idempotencyKey.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)
          : '';
      if (rawIdemKey) {
        pruneIdemMap(commRetryIdemCache);
        idemScopedKey = `${admin.uid}:${logId}:${rawIdemKey}`;
        const cached = commRetryIdemCache.get(idemScopedKey);
        if (cached && cached.expiresAt > Date.now()) {
          res.json({ ...cached.payload, deduplicated: true });
          return;
        }
      }

      lockKey = logId;
      if (commRetryInFlight.has(lockKey)) {
        res.status(409).json({
          success: false,
          errorCode: 'RETRY_ALREADY_IN_PROGRESS',
          error: 'A retry for this broadcast is already running. Please wait to prevent duplicate SMS sends.',
        });
        return;
      }
      commRetryInFlight.add(lockKey);

      const [logDoc, rawRecipients] = await Promise.all([
        fetchFirestoreDocAsUser(`platformCommLogs/${logId}`, admin.token),
        fetchFirestoreCollectionAllAsUser(`platformCommLogs/${logId}/recipients`, admin.token, 200, 600),
      ]);
      if (!logDoc) {
        res.status(404).json({ success: false, errorCode: 'LOG_NOT_FOUND', error: 'Broadcast log record not found.' });
        return;
      }

      const message = String(logDoc.message || '').trim();
      if (!message) {
        res.status(400).json({ success: false, errorCode: 'EMPTY_MESSAGE', error: 'Original broadcast message body is empty.' });
        return;
      }

      const allRecipients = rawRecipients
        .map((d) => parseStoredRecipientDoc(d, logId))
        .sort((a, b) => a.id.localeCompare(b.id));

      const requestedIds = Array.isArray(body.recipientIds)
        ? new Set(body.recipientIds.filter((x): x is string => typeof x === 'string' && VALID_ID_REGEX.test(x.trim())).map((x) => x.trim()))
        : null;

      // STRICT GUARD: ONLY failed or rejected recipients may ever be retried; NEVER delivered, accepted, or pending!
      const retryTargets = allRecipients.filter((r) => {
        if (r.status !== 'failed' && r.status !== 'rejected') return false;
        if (requestedIds && requestedIds.size > 0 && !requestedIds.has(r.id)) return false;
        return true;
      });

      const preservedCount = allRecipients.filter(
        (r) => r.status === 'delivered' || r.status === 'accepted' || r.status === 'pending'
      ).length;

      if (retryTargets.length === 0) {
        res.json({
          success: true,
          logId,
          retriedCount: 0,
          newlyAcceptedOrDelivered: 0,
          stillFailedCount: 0,
          preservedSucceededCount: preservedCount,
          message: 'No failed or rejected SMS recipients require retrying. All existing successful records remain intact.',
          recipients: allRecipients,
        });
        return;
      }

      const smsCfg = await resolvePlatformNextSmsConfig(admin.token);
      if (!smsCfg.token || !smsCfg.senderId) {
        res.status(400).json({
          success: false,
          errorCode: 'SMS_NOT_CONFIGURED',
          error: 'Platform NextSMS API token and Sender ID must be configured before retrying failed SMS.',
        });
        return;
      }

      const nextRetryNumber = Number(logDoc.retryCount || 0) + 1;
      const updatedMap = new Map<string, CommRecipientRecord>();
      let newlyProgressed = 0;
      let stillFailed = 0;

      // Dispatch ONLY eligible failed/rejected recipients with gentle pacing (concurrency 2 + 180ms delay)
      const retryChunks = chunkArray(retryTargets, 2);
      for (let cIdx = 0; cIdx < retryChunks.length; cIdx += 1) {
        if (cIdx > 0) {
          await sleepMs(180);
        }
        const chunk = retryChunks[cIdx];
        const results = await Promise.all(
          chunk.map(async (rcpt, tIdx) => {
            const phoneCheck = normalizeAndValidatePhone(rcpt.normalizedPhone || rcpt.phone);
            if (!phoneCheck.valid) {
              return {
                rcpt,
                invalidReason: phoneCheck.reason || 'Invalid phone number format',
                result: null as NextSmsSendResult | null,
                ref: '',
              };
            }
            const ref = `${logId}_r${nextRetryNumber}_${cIdx}_${tIdx}`.slice(0, 64);
            const result = await callNextSmsSendSingle(smsCfg.token, smsCfg.senderId, phoneCheck.normalized, message, ref);
            return { rcpt, invalidReason: '', result, ref, normalizedPhone: phoneCheck.normalized };
          })
        );

        const attemptIso = new Date().toISOString();
        for (const entry of results) {
          const prev = entry.rcpt;
          if (!entry.result) {
            stillFailed += 1;
            updatedMap.set(prev.id, {
              ...prev,
              status: 'failed',
              httpStatus: 0,
              failureCategory: 'invalid_phone',
              failureReason: `Invalid phone number (${prev.phone}): ${entry.invalidReason}`,
              providerGroupName: 'VALIDATION_FAILED',
              providerStatusName: 'INVALID_PHONE_NUMBER',
              providerMessage: entry.invalidReason,
              attemptCount: prev.attemptCount + 1,
              lastAttemptAtIso: attemptIso,
            });
            continue;
          }

          const r = entry.result;
          if (r.ok) {
            newlyProgressed += 1;
          } else {
            stillFailed += 1;
          }
          updatedMap.set(prev.id, {
            ...prev,
            normalizedPhone: entry.normalizedPhone || prev.normalizedPhone,
            status: r.providerStatus,
            httpStatus: r.httpStatus,
            providerMessageId: clampServerStr(r.messageId || prev.providerMessageId, 120),
            providerReference: clampServerStr(r.reference || entry.ref, 64),
            providerGroupName: clampServerStr(r.providerGroupName, 64),
            providerStatusName: clampServerStr(r.providerStatusName, 96),
            providerMessage: clampServerStr(r.providerDescription || r.error || '', 320),
            failureCategory: r.failureCategory,
            failureReason: r.ok ? '' : clampServerStr(r.error || r.providerDescription || 'Retry failed', 360),
            rawResponseSnippet: clampServerStr(r.rawResponseSnippet, 340),
            attemptCount: prev.attemptCount + 1,
            lastAttemptAtIso: attemptIso,
            deliveredAtIso: r.providerStatus === 'delivered' ? attemptIso : prev.deliveredAtIso,
          });
        }
      }

      // Persist ONLY the retried recipient documents (successful recipients remain 100% untouched!)
      const retriedWrites: FirestoreBatchWriteSpec[] = Array.from(updatedMap.values()).map((r) => ({
        docPath: `platformCommLogs/${logId}/recipients/${r.id}`,
        fields: {
          normalizedPhone: r.normalizedPhone,
          status: r.status,
          httpStatus: r.httpStatus,
          providerMessageId: r.providerMessageId,
          providerReference: r.providerReference,
          providerGroupName: r.providerGroupName,
          providerStatusName: r.providerStatusName,
          providerMessage: r.providerMessage,
          failureCategory: r.failureCategory,
          failureReason: r.failureReason,
          rawResponseSnippet: r.rawResponseSnippet,
          attemptCount: r.attemptCount,
          lastAttemptAtIso: r.lastAttemptAtIso,
          deliveredAtIso: r.deliveredAtIso,
        },
        updateMaskFields: [
          'normalizedPhone',
          'status',
          'httpStatus',
          'providerMessageId',
          'providerReference',
          'providerGroupName',
          'providerStatusName',
          'providerMessage',
          'failureCategory',
          'failureReason',
          'rawResponseSnippet',
          'attemptCount',
          'lastAttemptAtIso',
          'deliveredAtIso',
        ],
        serverTimestampFields: ['updatedAt'],
      }));

      for (const chunk of chunkArray(retriedWrites, 80)) {
        await commitFirestoreBatchAsUser(chunk, admin.token);
      }

      const mergedRecipients = allRecipients.map((r) => updatedMap.get(r.id) || r);
      const inAppDeliveredCount = Number(logDoc.inAppDeliveredCount || 0);
      const agg = computeCommAggregateFromRecipients(mergedRecipients, inAppDeliveredCount, 0);
      const adminName = clampServerStr(admin.email.split('@')[0] || 'Super Admin', 120) || 'Super Admin';

      await commitFirestoreBatchAsUser(
        [
          {
            docPath: `platformCommLogs/${logId}`,
            fields: {
              sentCount: agg.sentCount,
              acceptedCount: agg.acceptedCount,
              deliveredCount: agg.deliveredCount,
              pendingCount: agg.pendingCount,
              rejectedCount: agg.rejectedCount,
              failedCount: agg.failedCount,
              retryCount: nextRetryNumber,
              status: agg.status,
              errorSummary: agg.errorSummary,
            },
            updateMaskFields: [
              'sentCount',
              'acceptedCount',
              'deliveredCount',
              'pendingCount',
              'rejectedCount',
              'failedCount',
              'retryCount',
              'status',
              'errorSummary',
            ],
            serverTimestampFields: ['updatedAt'],
          },
          {
            docPath: `auditLogs/${makeMultiShopId('log')}`,
            fields: {
              tenantId: '',
              actorUid: admin.uid,
              actorEmail: clampServerStr(admin.email, 200),
              actorName: adminName,
              action: 'SUPER_ADMIN_COMM_RETRY_FAILED',
              entityType: 'platformCommLog',
              entityId: logId,
              summary: clampServerStr(
                `Retried ${retryTargets.length} failed/rejected SMS recipient(s) for broadcast ${logId} (preserved ${preservedCount} already succeeded): ${newlyProgressed} now accepted/delivered, ${stillFailed} still failed.`,
                400
              ),
              newValue: agg.status,
            },
            serverTimestampFields: ['createdAt'],
          },
        ],
        admin.token
      );

      const responsePayload: Record<string, unknown> = {
        success: true,
        logId,
        retriedCount: retryTargets.length,
        newlyAcceptedOrDelivered: newlyProgressed,
        stillFailedCount: stillFailed,
        preservedSucceededCount: preservedCount,
        status: agg.status,
        sentCount: agg.sentCount,
        acceptedCount: agg.acceptedCount,
        deliveredCount: agg.deliveredCount,
        pendingCount: agg.pendingCount,
        rejectedCount: agg.rejectedCount,
        failedCount: agg.failedCount,
        retryCount: nextRetryNumber,
        errorSummary: agg.errorSummary,
        recipients: mergedRecipients,
      };

      if (idemScopedKey) {
        commRetryIdemCache.set(idemScopedKey, {
          expiresAt: Date.now() + 5 * 60_000,
          payload: responsePayload,
        });
      }

      res.json(responsePayload);
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to retry failed recipients.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'ADMIN_COMM_RETRY_ERROR', error: msg });
    } finally {
      if (lockKey) {
        commRetryInFlight.delete(lockKey);
      }
    }
  });

  app.post('/api/admin/communication/broadcast/:logId/refresh-reports', async (req: Request, res: Response) => {
    try {
      const admin = await requireSuperAdmin(req);
      const logId = String(req.params.logId || '').trim();
      if (!logId || !VALID_ID_REGEX.test(logId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_LOG_ID', error: 'Valid broadcast log ID is required.' });
        return;
      }

      const [logDoc, rawRecipients] = await Promise.all([
        fetchFirestoreDocAsUser(`platformCommLogs/${logId}`, admin.token),
        fetchFirestoreCollectionAllAsUser(`platformCommLogs/${logId}/recipients`, admin.token, 200, 600),
      ]);
      if (!logDoc) {
        res.status(404).json({ success: false, errorCode: 'LOG_NOT_FOUND', error: 'Broadcast log record not found.' });
        return;
      }

      const allRecipients = rawRecipients
        .map((d) => parseStoredRecipientDoc(d, logId))
        .sort((a, b) => a.id.localeCompare(b.id));

      const checkable = allRecipients.filter(
        (r) =>
          (r.status === 'accepted' || r.status === 'pending') &&
          Boolean(r.providerMessageId || r.providerReference)
      );

      if (checkable.length === 0) {
        res.json({
          success: true,
          logId,
          checkedCount: 0,
          updatedCount: 0,
          message: 'No accepted or pending SMS messages require a NextSMS delivery report check.',
          recipients: allRecipients,
        });
        return;
      }

      const smsCfg = await resolvePlatformNextSmsConfig(admin.token);
      if (!smsCfg.token) {
        res.status(400).json({
          success: false,
          errorCode: 'SMS_NOT_CONFIGURED',
          error: 'Platform NextSMS API token is not configured.',
        });
        return;
      }

      const updatedMap = new Map<string, CommRecipientRecord>();
      let updatedCount = 0;

      for (let cIdx = 0; cIdx < Math.ceil(checkable.length / 2); cIdx += 1) {
        if (cIdx > 0) await sleepMs(140);
        const chunk = checkable.slice(cIdx * 2, cIdx * 2 + 2);
        const lookups = await Promise.all(
          chunk.map((rcpt) =>
            callNextSmsFetchDeliveryReport(smsCfg.token, rcpt.providerMessageId, rcpt.providerReference).then((dlr) => ({
              rcpt,
              dlr,
            }))
          )
        );
        for (const { rcpt, dlr } of lookups) {
          if (!dlr.found) continue;
          // Never downgrade an already confirmed delivered recipient
          const nextStatus: SmsRecipientDeliveryStatus =
            rcpt.status === 'delivered' ? 'delivered' : dlr.providerStatus;
          if (
            nextStatus !== rcpt.status ||
            dlr.providerStatusName !== rcpt.providerStatusName ||
            dlr.providerDescription !== rcpt.providerMessage
          ) {
            updatedCount += 1;
            updatedMap.set(rcpt.id, {
              ...rcpt,
              status: nextStatus,
              httpStatus: dlr.httpStatus || rcpt.httpStatus,
              providerGroupName: clampServerStr(dlr.providerGroupName, 64),
              providerStatusName: clampServerStr(dlr.providerStatusName, 96),
              providerMessage: clampServerStr(dlr.providerDescription, 320),
              failureCategory: nextStatus === 'failed' || nextStatus === 'rejected' ? dlr.failureCategory : 'none',
              failureReason:
                nextStatus === 'failed' || nextStatus === 'rejected'
                  ? clampServerStr(dlr.providerDescription, 360)
                  : '',
              rawResponseSnippet: clampServerStr(dlr.rawResponseSnippet, 340),
              deliveredAtIso: dlr.deliveredAtIso || rcpt.deliveredAtIso,
            });
          }
        }
      }

      if (updatedMap.size > 0) {
        const writes: FirestoreBatchWriteSpec[] = Array.from(updatedMap.values()).map((r) => ({
          docPath: `platformCommLogs/${logId}/recipients/${r.id}`,
          fields: {
            status: r.status,
            httpStatus: r.httpStatus,
            providerGroupName: r.providerGroupName,
            providerStatusName: r.providerStatusName,
            providerMessage: r.providerMessage,
            failureCategory: r.failureCategory,
            failureReason: r.failureReason,
            rawResponseSnippet: r.rawResponseSnippet,
            deliveredAtIso: r.deliveredAtIso,
          },
          updateMaskFields: [
            'status',
            'httpStatus',
            'providerGroupName',
            'providerStatusName',
            'providerMessage',
            'failureCategory',
            'failureReason',
            'rawResponseSnippet',
            'deliveredAtIso',
          ],
          serverTimestampFields: ['updatedAt'],
        }));
        for (const chunk of chunkArray(writes, 80)) {
          await commitFirestoreBatchAsUser(chunk, admin.token);
        }
      }

      const mergedRecipients = allRecipients.map((r) => updatedMap.get(r.id) || r);
      const inAppDeliveredCount = Number(logDoc.inAppDeliveredCount || 0);
      const agg = computeCommAggregateFromRecipients(mergedRecipients, inAppDeliveredCount, 0);

      if (updatedMap.size > 0) {
        await commitFirestoreBatchAsUser(
          [
            {
              docPath: `platformCommLogs/${logId}`,
              fields: {
                sentCount: agg.sentCount,
                acceptedCount: agg.acceptedCount,
                deliveredCount: agg.deliveredCount,
                pendingCount: agg.pendingCount,
                rejectedCount: agg.rejectedCount,
                failedCount: agg.failedCount,
                status: agg.status,
                errorSummary: agg.errorSummary,
              },
              updateMaskFields: [
                'sentCount',
                'acceptedCount',
                'deliveredCount',
                'pendingCount',
                'rejectedCount',
                'failedCount',
                'status',
                'errorSummary',
              ],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          admin.token
        );
      }

      res.json({
        success: true,
        logId,
        checkedCount: checkable.length,
        updatedCount,
        status: agg.status,
        sentCount: agg.sentCount,
        acceptedCount: agg.acceptedCount,
        deliveredCount: agg.deliveredCount,
        pendingCount: agg.pendingCount,
        rejectedCount: agg.rejectedCount,
        failedCount: agg.failedCount,
        errorSummary: agg.errorSummary,
        recipients: mergedRecipients,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to refresh NextSMS delivery reports.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'ADMIN_COMM_DLR_ERROR', error: msg });
    }
  });

  // =========================================================================
  // SUPER ADMIN SUPPORT ACCESS SESSION CONTROL (NO OWNER LOGIN ALERTS; FULL AUDIT)
  // =========================================================================

  app.post('/api/admin/support-access/start', async (req: Request, res: Response) => {
    try {
      const admin = await requireSuperAdmin(req);
      const body = (req.body || {}) as {
        tenantId?: unknown;
        reason?: unknown;
        restrictedInvestigation?: unknown;
      };
      const tenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 400) : '';
      const restrictedInvestigation = Boolean(body.restrictedInvestigation);

      if (!tenantId || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_TENANT_ID', error: 'Valid shop ID is required.' });
        return;
      }
      if (reason.length < 5) {
        res.status(400).json({ success: false, errorCode: 'INVALID_REASON', error: 'A clear support access reason (at least 5 characters) is required.' });
        return;
      }

      const tenantDoc = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, admin.token);
      if (!tenantDoc) {
        res.status(404).json({ success: false, errorCode: 'TENANT_NOT_FOUND', error: 'Target shop not found.' });
        return;
      }

      const tenantName = clampServerStr(String(tenantDoc.name || tenantId), 120);
      const adminName = clampServerStr(admin.email.split('@')[0] || 'Super Admin', 120) || 'Super Admin';
      const sessionId = makeMultiShopId('sup');
      const auditId = makeMultiShopId('log');
      const startedIso = new Date().toISOString();
      const initialAction = clampServerStr(
        `[${startedIso}] Opened ${tenantName} workspace via authorized Super Admin support session`,
        220
      );

      // SECURITY & NOTIFICATION CONTROL:
      // Authorized Super Admin workspace access is verified server-side via requireSuperAdmin().
      // ownerNotified is explicitly FALSE and ZERO platformNotifications / login alerts / SMS / emails
      // are sent to the shop owner. Complete audit trail is recorded in supportAccessLogs & central auditLogs.
      const writes: FirestoreBatchWriteSpec[] = [
        {
          docPath: `supportAccessLogs/${sessionId}`,
          fields: {
            superAdminUid: admin.uid,
            superAdminEmail: clampServerStr(admin.email, 200),
            superAdminName: adminName,
            tenantId,
            tenantName,
            reason,
            restrictedInvestigation,
            ownerNotified: false,
            authMechanism: 'verified_super_admin_session',
            actionsSummary: clampServerStr('Authorized Super Admin support session started', 600),
            actionsPerformed: [initialAction],
            actionCount: 1,
          },
          serverTimestampFields: ['startedAt'],
        },
        {
          docPath: `auditLogs/${auditId}`,
          fields: {
            tenantId,
            actorUid: admin.uid,
            actorEmail: clampServerStr(admin.email, 200),
            actorName: adminName,
            action: 'SUPER_ADMIN_SUPPORT_ENTER',
            entityType: 'supportAccess',
            entityId: sessionId,
            summary: clampServerStr(
              `Authorized Super Admin (${admin.email}) entered ${tenantName} workspace (owner login alert suppressed). Reason: ${reason}`,
              400
            ),
            newValue: 'verified_super_admin_session',
          },
          serverTimestampFields: ['createdAt'],
        },
      ];

      await commitFirestoreBatchAsUser(writes, admin.token);

      res.json({
        success: true,
        sessionId,
        tenantId,
        tenantName,
        ownerNotified: false,
        authMechanism: 'verified_super_admin_session',
        startedAtIso: startedIso,
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to start support access session.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'SUPPORT_ACCESS_START_ERROR', error: msg });
    }
  });

  app.post('/api/admin/support-access/action', async (req: Request, res: Response) => {
    try {
      const admin = await requireSuperAdmin(req);
      const body = (req.body || {}) as {
        sessionId?: unknown;
        actionLabel?: unknown;
        details?: unknown;
      };
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const actionLabel = typeof body.actionLabel === 'string' ? body.actionLabel.trim().slice(0, 120) : '';
      const details = typeof body.details === 'string' ? body.details.trim().slice(0, 180) : '';

      if (!sessionId || !VALID_ID_REGEX.test(sessionId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_SESSION_ID', error: 'Valid support session ID is required.' });
        return;
      }
      if (actionLabel.length < 2) {
        res.status(400).json({ success: false, errorCode: 'INVALID_ACTION', error: 'Action description is required.' });
        return;
      }

      const existingSession = await fetchFirestoreDocAsUser(`supportAccessLogs/${sessionId}`, admin.token);
      if (!existingSession) {
        res.status(404).json({ success: false, errorCode: 'SESSION_NOT_FOUND', error: 'Support session not found.' });
        return;
      }

      const prevActions = Array.isArray(existingSession.actionsPerformed)
        ? existingSession.actionsPerformed.map((x) => String(x)).filter(Boolean)
        : [];
      const entry = clampServerStr(
        `[${new Date().toISOString()}] ${actionLabel}${details ? ` — ${details}` : ''}`,
        220
      );
      const nextActions = [...prevActions, entry].slice(-40);
      const nextCount = Number(existingSession.actionCount || prevActions.length) + 1;
      const summary = clampServerStr(
        `${nextCount} action(s) recorded. Latest: ${actionLabel}${details ? ` (${details})` : ''}`,
        600
      );

      const writes: FirestoreBatchWriteSpec[] = [
        {
          docPath: `supportAccessLogs/${sessionId}`,
          fields: {
            actionsPerformed: nextActions,
            actionCount: nextCount,
            actionsSummary: summary,
          },
          updateMaskFields: ['actionsPerformed', 'actionCount', 'actionsSummary'],
        },
      ];

      await commitFirestoreBatchAsUser(writes, admin.token);
      res.json({ success: true, sessionId, actionCount: nextCount });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({
          success: false,
          errorCode: err.firestoreStatus === 401 ? 'FIRESTORE_UNAUTHENTICATED' : 'FIRESTORE_PERMISSION_DENIED',
          error: err.firestoreDetail,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to record support session action.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'SUPPORT_ACCESS_ACTION_ERROR', error: msg });
    }
  });

  app.post('/api/admin/support-access/end', async (req: Request, res: Response) => {
    try {
      const admin = await requireSuperAdmin(req);
      const body = (req.body || {}) as {
        sessionId?: unknown;
        actionsSummary?: unknown;
      };
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      if (!sessionId || !VALID_ID_REGEX.test(sessionId)) {
        res.status(400).json({ success: false, errorCode: 'INVALID_SESSION_ID', error: 'Valid support session ID is required.' });
        return;
      }

      const existingSession = await fetchFirestoreDocAsUser(`supportAccessLogs/${sessionId}`, admin.token);
      if (!existingSession) {
        res.status(404).json({ success: false, errorCode: 'SESSION_NOT_FOUND', error: 'Support session not found.' });
        return;
      }

      const tenantId = String(existingSession.tenantId || '');
      const tenantName = String(existingSession.tenantName || tenantId);
      const adminName = clampServerStr(admin.email.split('@')[0] || 'Super Admin', 120) || 'Super Admin';
      const prevActions = Array.isArray(existingSession.actionsPerformed)
        ? existingSession.actionsPerformed.map((x) => String(x)).filter(Boolean)
        : [];
      const closeEntry = clampServerStr(`[${new Date().toISOString()}] Closed Super Admin support session cleanly`, 220);
      const nextActions = [...prevActions, closeEntry].slice(-40);
      const nextCount = Number(existingSession.actionCount || prevActions.length) + 1;
      const customSummary = typeof body.actionsSummary === 'string' && body.actionsSummary.trim()
        ? body.actionsSummary.trim()
        : `Support session on ${tenantName} closed cleanly (${nextCount} action(s) logged).`;

      const auditId = makeMultiShopId('log');
      const writes: FirestoreBatchWriteSpec[] = [
        {
          docPath: `supportAccessLogs/${sessionId}`,
          fields: {
            actionsPerformed: nextActions,
            actionCount: nextCount,
            actionsSummary: clampServerStr(customSummary, 600),
          },
          updateMaskFields: ['endedAt', 'actionsPerformed', 'actionCount', 'actionsSummary'],
          serverTimestampFields: ['endedAt'],
        },
        {
          docPath: `auditLogs/${auditId}`,
          fields: {
            tenantId,
            actorUid: admin.uid,
            actorEmail: clampServerStr(admin.email, 200),
            actorName: adminName,
            action: 'SUPER_ADMIN_SUPPORT_EXIT',
            entityType: 'supportAccess',
            entityId: sessionId,
            summary: clampServerStr(customSummary, 400),
            newValue: 'closed',
          },
          serverTimestampFields: ['createdAt'],
        },
      ];

      await commitFirestoreBatchAsUser(writes, admin.token);
      res.json({ success: true, sessionId, actionCount: nextCount });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        res.status(403).json({ success: false, errorCode: err.errorCode, error: err.diagnosticMessage });
        return;
      }
      if (err instanceof FirestoreAccessError) {
        res.status(err.firestoreStatus).json({ success: false, errorCode: 'FIRESTORE_DENIED', error: err.firestoreDetail });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to close support access session.';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ success: false, errorCode: 'UNAUTHENTICATED', error: 'Authentication required.' });
        return;
      }
      res.status(500).json({ success: false, errorCode: 'SUPPORT_ACCESS_END_ERROR', error: msg });
    }
  });

  // API 404 JSON catch-all: NEVER allow unmatched /api/* routes to fall through to Vite/index.html!
  app.all('/api/*', (req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      status: 'failed',
      errorCode: 'API_ROUTE_NOT_FOUND',
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Global JSON error handler for /api/* routes (prevents Express HTML stack traces from breaking JSON clients)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      res.status(500).json({
        success: false,
        status: 'failed',
        errorCode: 'INTERNAL_SERVER_ERROR',
        error: msg,
      });
      return;
    }
    next(err);
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  // Vite dev middleware or static production build (Node / Cloud Run / AI Studio runtime only)
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(__dirname, 'dist'));
  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FertiCare ERP server listening on http://0.0.0.0:${PORT}`);
  });
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (!IS_SERVERLESS && isDirectEntry) {
  startServer().catch((err) => {
    console.error('Failed to start FertiCare ERP server:', err);
    process.exit(1);
  });
}
