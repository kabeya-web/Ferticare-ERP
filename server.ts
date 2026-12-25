import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig: FirebaseAppletConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf-8')
);

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const PORT = Number(process.env.PORT) || 3000;

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const NEXTSMS_BASE_URL = 'https://messaging-service.co.tz/api/sms/v2';

// Derive 32-byte AES-256-GCM encryption key from server environment
const FALLBACK_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
function getEncryptionKey(): Buffer {
  const raw = process.env.SMS_ENCRYPTION_KEY || process.env.GEMINI_API_KEY || FALLBACK_EPHEMERAL_SECRET;
  return crypto.createHash('sha256').update(raw).digest();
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
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  const dec = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]);
  return dec.toString('utf8');
}

function normalizeTzPhone(phone: string): string | null {
  const digits = phone.replace(/[^0-9]/g, '');
  if (!digits) return null;
  if (digits.startsWith('255') && digits.length === 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `255${digits.slice(1)}`;
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `255${digits}`;
  }
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return null;
}

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  token: string;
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

  const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: `https://securetoken.google.com/${PROJECT_ID}`,
    audience: PROJECT_ID,
  });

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
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toFirestoreValue) } };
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
    throw new Error('FORBIDDEN');
  }
  if (!resp.ok) {
    throw new Error(`FIRESTORE_ERROR_${resp.status}`);
  }
  const json = (await resp.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> };
  return parseFirestoreDoc(json);
}

async function fetchFirestoreCollectionAsUser(collectionPath: string, idToken: string, pageSize = 100): Promise<Record<string, unknown>[]> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${collectionPath}?pageSize=${pageSize}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return [];
  if (resp.status === 403 || resp.status === 401) {
    throw new Error('FORBIDDEN');
  }
  if (!resp.ok) {
    throw new Error(`FIRESTORE_ERROR_${resp.status}`);
  }
  const json = (await resp.json()) as { documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }> };
  return (json.documents ?? []).map(parseFirestoreDoc);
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
    throw new Error('FORBIDDEN');
  }
  if (!resp.ok) {
    const errBody = await resp.text();
    throw new Error(`FIRESTORE_WRITE_${resp.status}: ${errBody.slice(0, 220)}`);
  }
}

async function callNextSmsBalance(apiToken: string): Promise<{ ok: boolean; status: number; balanceText: string; raw?: unknown; error?: string }> {
  try {
    const resp = await fetch(`${NEXTSMS_BASE_URL}/balance`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        Accept: 'application/json',
      },
    });
    const text = await resp.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }

    if (!resp.ok) {
      const errDetail =
        typeof parsed === 'object' && parsed !== null
          ? JSON.stringify(parsed).slice(0, 220)
          : text.slice(0, 220);
      return {
        ok: false,
        status: resp.status,
        balanceText: '',
        raw: parsed,
        error: `NextSMS API responded with HTTP ${resp.status}${errDetail ? `: ${errDetail}` : ''}`,
      };
    }

    // Extract balance value cleanly from NextSMS v2 JSON shapes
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
      balanceVal = typeof parsed === 'string' ? parsed.slice(0, 60) : 'Connected (check account)';
    }

    return { ok: true, status: resp.status, balanceText: balanceVal, raw: parsed };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      balanceText: '',
      error: `Unable to reach NextSMS API v2: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

async function callNextSmsSendSingle(
  apiToken: string,
  from: string,
  to: string,
  text: string
): Promise<{ ok: boolean; status: number; error?: string; raw?: unknown }> {
  try {
    const resp = await fetch(`${NEXTSMS_BASE_URL}/text/single`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        from,
        to,
        text,
      }),
    });
    const rawText = await resp.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }

    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        raw: parsed,
        error: `HTTP ${resp.status}: ${typeof parsed === 'object' ? JSON.stringify(parsed).slice(0, 180) : rawText.slice(0, 180)}`,
      };
    }

    // Check NextSMS per-message status if returned in messages[]
    if (typeof parsed === 'object' && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.messages) && obj.messages.length > 0) {
        const first = obj.messages[0] as Record<string, unknown>;
        const st = first.status as Record<string, unknown> | undefined;
        const groupName = typeof st?.groupName === 'string' ? st.groupName.toUpperCase() : '';
        if (groupName === 'REJECTED' || groupName === 'UNDELIVERABLE') {
          return {
            ok: false,
            status: 422,
            raw: parsed,
            error: `NextSMS ${groupName}: ${String(st?.description || st?.name || 'Rejected')}`,
          };
        }
      }
    }

    return { ok: true, status: resp.status, raw: parsed };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: `Network error calling NextSMS: ${err instanceof Error ? err.message : 'Unknown'}`,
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

const PLATFORM_BOOTSTRAPPED_ADMIN = 'mzakiruramadhan95@gmail.com';

function isTenantSubscriptionActive(
  tenant: Record<string, unknown> | null,
  callerEmail: string
): boolean {
  if (callerEmail.toLowerCase() === PLATFORM_BOOTSTRAPPED_ADMIN) return true;
  if (!tenant) return false;
  const status = String(tenant.subscriptionStatus || '');
  if (status !== 'active' && status !== 'trial') return false;
  const expiresRaw = tenant.subscriptionExpiresAt;
  if (typeof expiresRaw === 'string' && expiresRaw) {
    const ms = Date.parse(expiresRaw);
    if (Number.isFinite(ms) && ms <= Date.now()) return false;
  }
  return true;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', platform: 'FertiCare ERP' });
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
          connected: false,
          error: result.error || 'NextSMS connection failed.',
          checkedAt,
        });
        return;
      }

      res.json({
        connected: true,
        balance: result.balanceText,
        checkedAt,
        mode: creds.mode,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Only the shop owner or platform administrator can test SMS credentials.' });
        return;
      }
      res.status(400).json({ connected: false, error: msg });
    }
  });

  app.post('/api/sms/send-test', async (req: Request, res: Response) => {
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
      if (typeof toPhone !== 'string') {
        res.status(400).json({ error: 'Phone number is required.' });
        return;
      }
      const normalized = normalizeTzPhone(toPhone);
      if (!normalized) {
        res.status(400).json({ error: 'Invalid phone number. Use Tanzanian format e.g. 0712345678 or 255712345678.' });
        return;
      }
      const text = typeof message === 'string' && message.trim()
        ? message.trim().slice(0, 500)
        : 'Test SMS from FertiCare ERP via NextSMS API v2.';

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!isTenantSubscriptionActive(tenant, caller.email)) {
        res.status(402).json({
          sent: false,
          error: 'Shop subscription is expired or suspended. Please renew your subscription to send SMS.',
        });
        return;
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      if (!creds.config.sendingEnabled) {
        res.status(400).json({ error: 'SMS sending is currently toggled off in My SMS API Settings.' });
        return;
      }

      const sendRes = await callNextSmsSendSingle(creds.token, creds.senderId, normalized, text);
      if (!sendRes.ok) {
        res.status(502).json({
          sent: false,
          error: sendRes.error || 'NextSMS rejected the test SMS.',
        });
        return;
      }

      res.json({ sent: true, to: normalized, senderId: creds.senderId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Only the shop owner or platform administrator can send a test SMS.' });
        return;
      }
      res.status(400).json({ sent: false, error: msg });
    }
  });

  app.post('/api/sms/send-campaign', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseBearer(req);
      if (!caller.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return;
      }

      const { tenantId, recipients } = req.body as {
        tenantId?: unknown;
        recipients?: unknown;
      };
      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }
      if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > 100) {
        res.status(400).json({ error: 'Provide between 1 and 100 recipients per campaign dispatch.' });
        return;
      }

      const tenant = await fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token);
      if (!isTenantSubscriptionActive(tenant, caller.email)) {
        res.status(402).json({
          error: 'Shop subscription is expired or suspended. Renew your plan to dispatch SMS campaigns.',
        });
        return;
      }

      const creds = await resolveShopSmsCredentials(tenantId, caller.token);
      if (!creds.config.sendingEnabled) {
        res.status(400).json({ error: 'SMS sending is disabled in My SMS API Settings. Enable sending first.' });
        return;
      }

      let deliveredCount = 0;
      let failedCount = 0;
      const errors: string[] = [];

      for (const raw of recipients) {
        const rec = raw as { phone?: unknown; text?: unknown };
        const norm = typeof rec.phone === 'string' ? normalizeTzPhone(rec.phone) : null;
        const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 1200) : '';
        if (!norm || !text) {
          failedCount += 1;
          errors.push(`Invalid phone or empty text (${String(rec.phone || '')})`);
          continue;
        }
        const resSingle = await callNextSmsSendSingle(creds.token, creds.senderId, norm, text);
        if (resSingle.ok) {
          deliveredCount += 1;
        } else {
          failedCount += 1;
          if (errors.length < 5) {
            errors.push(`${norm}: ${resSingle.error || 'Failed'}`);
          }
        }
      }

      const status =
        deliveredCount > 0 && failedCount === 0
          ? 'sent'
          : deliveredCount > 0 && failedCount > 0
            ? 'partial'
            : 'failed';

      res.json({
        status,
        deliveredCount,
        failedCount,
        errorSummary: errors.join('; ').slice(0, 380),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Not authorized to dispatch SMS for this shop. Shop owner credentials are required.' });
        return;
      }
      res.status(400).json({ error: msg });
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
        res.status(502).json({ connected: false, error: result.error, checkedAt });
        return;
      }
      res.json({ connected: true, balance: result.balanceText, checkedAt });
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
      res.status(500).json({ connected: false, error: msg });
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

      const { tenantId, question, history } = req.body as {
        tenantId?: unknown;
        question?: unknown;
        history?: unknown;
      };

      if (typeof tenantId !== 'string' || !VALID_ID_REGEX.test(tenantId)) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }
      if (typeof question !== 'string' || question.trim().length < 2 || question.length > 1500) {
        res.status(400).json({ error: 'Please enter a business question between 2 and 1,500 characters.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
        return;
      }

      const [tenant, products, sales, expenses, debts, customers, savingsActivities] = await Promise.all([
        fetchFirestoreDocAsUser(`tenants/${tenantId}`, caller.token),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/products`, caller.token, 150),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/sales`, caller.token, 150),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/expenses`, caller.token, 150),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/debts`, caller.token, 150),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/customers`, caller.token, 100),
        fetchFirestoreCollectionAsUser(`tenants/${tenantId}/savingsActivities`, caller.token, 50).catch(() => []),
      ]);

      if (!tenant) {
        res.status(404).json({ error: 'Tenant shop not found.' });
        return;
      }
      if (!isTenantSubscriptionActive(tenant, caller.email)) {
        res.status(402).json({
          error: 'Shop subscription is expired or suspended. Renew your plan to use the AI Business Assistant.',
        });
        return;
      }

      // Admin-only financial data isolation: attempt to fetch /productCosts & /saleFinancials.
      // Firestore Security Rules strictly allow ONLY Shop Owner & Super Admin to read these collections!
      let canSeeFinancialCosts = false;
      let productCosts: Record<string, unknown>[] = [];
      let saleFinancials: Record<string, unknown>[] = [];
      try {
        [productCosts, saleFinancials] = await Promise.all([
          fetchFirestoreCollectionAsUser(`tenants/${tenantId}/productCosts`, caller.token, 200),
          fetchFirestoreCollectionAsUser(`tenants/${tenantId}/saleFinancials`, caller.token, 200),
        ]);
        canSeeFinancialCosts = true;
      } catch {
        canSeeFinancialCosts = false;
      }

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

      const currency = String(tenant.currency || 'TZS');
      const activeSales = sales.filter((s) => s.status !== 'cancelled');
      const activeExpenses = expenses.filter((e) => e.status !== 'voided');
      const totalRevenue = activeSales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0);
      const totalExpenses = activeExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
      const outstandingDebts = debts
        .filter((d) => d.status !== 'settled')
        .reduce((acc, d) => acc + Number(d.balance || 0), 0);

      let totalCogs = 0;
      let grossProfit = 0;
      let inventoryValuation = 0;
      if (canSeeFinancialCosts) {
        for (const s of activeSales) {
          const fin = finBySaleId[String(s.id)];
          const saleCost = fin ? fin.totalCost : Number(s.costOfGoods || 0);
          totalCogs += saleCost;
        }
        grossProfit = totalRevenue - totalCogs;
        inventoryValuation = products.reduce((acc, p) => {
          const buy = costByProductId[String(p.id)] ?? Number(p.purchasePrice || 0);
          return acc + buy * Number(p.stockQuantity || 0);
        }, 0);
      }

      const lowStockProducts = products
        .filter((p) => Number(p.stockQuantity || 0) <= Number(p.lowStockThreshold || 5))
        .map((p) => ({
          name: p.name,
          stock: p.stockQuantity,
          threshold: p.lowStockThreshold,
          unit: p.unit,
        }));

      const todayIso = new Date().toISOString().slice(0, 10);
      const ninetyDaysLater = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
      const expiringSoon = products
        .filter((p) => typeof p.expiryDate === 'string' && p.expiryDate.length >= 8 && p.expiryDate <= ninetyDaysLater)
        .map((p) => ({ name: p.name, expiryDate: p.expiryDate, stock: p.stockQuantity, expired: String(p.expiryDate) < todayIso }));

      const productStats: Record<string, { name: string; qtySold: number; revenue: number }> = {};
      for (const s of activeSales) {
        const items = Array.isArray(s.items) ? s.items : [];
        for (const rawItem of items) {
          const item = rawItem as Record<string, unknown>;
          const key = String(item.productId || item.name || 'unknown');
          if (!productStats[key]) {
            productStats[key] = { name: String(item.name || 'Item'), qtySold: 0, revenue: 0 };
          }
          productStats[key].qtySold += Number(item.qty || 0);
          productStats[key].revenue += Number(item.total || 0);
        }
      }
      const rankedProducts = Object.values(productStats).sort((a, b) => b.revenue - a.revenue);

      const expenseByCategory: Record<string, number> = {};
      for (const e of activeExpenses) {
        const cat = String(e.category || 'Other');
        expenseByCategory[cat] = (expenseByCategory[cat] || 0) + Number(e.amount || 0);
      }

      const metrics: Record<string, unknown> = {
        totalSalesCount: activeSales.length,
        totalRevenue,
        totalExpenses,
        outstandingDebts,
        openDebtCount: debts.filter((d) => d.status !== 'settled').length,
        totalCustomers: customers.length,
        totalProducts: products.length,
      };
      if (canSeeFinancialCosts) {
        metrics.totalCostOfGoodsSold = totalCogs;
        metrics.grossProfit = grossProfit;
        metrics.netOperatingProfit = grossProfit - totalExpenses;
        metrics.inventoryValuationAtCost = inventoryValuation;
      }

      const businessSnapshot = {
        shopName: tenant.name,
        businessType: tenant.businessType,
        currency,
        asOfDate: todayIso,
        viewerCanSeeBuyingPricesAndProfit: canSeeFinancialCosts,
        metrics,
        topProducts: rankedProducts.slice(0, 10),
        lowStockProducts: lowStockProducts.slice(0, 15),
        expiringSoonProducts: expiringSoon.slice(0, 15),
        expenseByCategory,
        savingsActivitiesCount: savingsActivities.length,
        savingsTotalBalance: savingsActivities.reduce((acc, a) => acc + Number(a.outstandingBalance || 0), 0),
        recentSalesSample: activeSales.slice(0, 15).map((s) => ({
          date: s.saleDate,
          receipt: s.receiptNumber,
          total: s.totalAmount,
          paid: s.amountPaid,
          status: s.status,
          customer: s.customerName,
          staff: s.soldByName,
        })),
        openDebtsSample: debts
          .filter((d) => d.status !== 'settled')
          .slice(0, 15)
          .map((d) => ({
            customer: d.customerName,
            balance: d.balance,
            dueDate: d.dueDate,
            status: d.status,
          })),
      };

      const safeHistory: Array<{ role: 'user' | 'model'; text: string }> = [];
      if (Array.isArray(history)) {
        for (const h of history.slice(-8)) {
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

      const systemInstruction = `You are Msaidizi, the FertiCare ERP Business Intelligence Assistant for "${String(tenant.name)}".
You ONLY analyze and answer based on the authenticated tenant's real business data provided below.
Never fabricate sales, products, or numbers. Savings & Investment (Akiba na Uwekezaji) are separate asset movements and NOT operating expenses or sales revenue.
${canSeeFinancialCosts ? 'This user is an authorized Administrator and may view buying costs, stock valuation, and profit.' : 'STRICT PRIVACY RULE: This user is NOT an administrator. Do NOT estimate, reveal, or speculate about buying prices, cost of goods, stock valuation at cost, or profit margins. Explain clearly that buying cost and profit figures are restricted to Administrators.'}
Format currency amounts cleanly in ${currency}. Keep answers concise, structured, and actionable.

LIVE TENANT DATA SNAPSHOT (JSON):
${JSON.stringify(businessSnapshot)}`;

      const conversationPrompt = safeHistory.length > 0
        ? `${safeHistory.map((m) => `${m.role === 'user' ? 'Shop User' : 'Assistant'}: ${m.text}`).join('\n')}\nShop User: ${question.trim()}`
        : question.trim();

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: conversationPrompt,
        system_instruction: systemInstruction,
        store: false,
      });

      const answer = interaction.output_text?.trim() || 'No analysis returned. Please rephrase your question.';
      res.json({
        answer,
        snapshotSummary: metrics,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected server error';
      if (msg === 'UNAUTHENTICATED') {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Access denied: you do not have permission to analyze this shop.' });
        return;
      }
      console.error('AI Assistant Error:', err);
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
      if (!process.env.GEMINI_API_KEY) {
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
      if (!isTenantSubscriptionActive(tenant, caller.email)) {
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

      const prompt = `Today is ${todayIso}. Shop: "${String(tenant.name)}".
Analyze these real pharmacy/shop customer records and return STRICT JSON (no markdown fences) with shape:
{"summary":"1-2 sentence overview","suggestions":[{"customerId":"...","customerName":"...","customerPhone":"...","dueDate":"YYYY-MM-DD","reason":"short reason based strictly on their records","recommendedAction":"concrete next step for staff"}]}
Pick up to 6 highest-priority customers who need follow-up (e.g. refill check-in, fertility/medication care check-in, overdue balance follow-up, or potential customer conversion). Only reference real customerIds from the input.

CUSTOMERS JSON:
${JSON.stringify(compactCustomers)}`;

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
        res.json({
          summary: String(parsed.summary || 'Msaidizi analyzed your customer care records.'),
          suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 8) : [],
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
      if (!isTenantSubscriptionActive(tenant, caller.email)) {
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

  // Vite dev middleware or static production build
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

startServer().catch((err) => {
  console.error('Failed to start FertiCare ERP server:', err);
  process.exit(1);
});
