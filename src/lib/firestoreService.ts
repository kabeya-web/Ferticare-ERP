import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { safeFetchJson } from './apiClient';
import { normalizeAndValidatePhone } from './communicationCenterEngine';
import {
  clampNonNeg,
  clampStr,
  detectLoginIdentifier,
  generateReceiptNumber,
  generateSafeId,
  maskEmailAddress,
  normalizeLoginPhone,
  normalizeTanzanianPhone,
  sanitizeId,
  todayIsoDate,
} from './format';
import { groupCartByShop, type MultiShopCartItem } from './cartStorage';
import { calculateVat, carryForwardVatWithoutDuplication } from './vatEngine';
import { computeDosageMilestones, generateDosageRemindersFromStartDate } from './followUpEngine';
import {
  getFollowUpActionLabel,
  isValidFollowUpActionCode,
  matchPredefinedActionCode,
} from './followUpActions';
import { DEFAULT_18_MESSAGE_TEMPLATES } from './messageTemplates';
import {
  buildNextReceiptVersionState,
  computeSaleEditStockDeltas,
  reconcileSaleEditPayments,
} from './saleEditEngine';
import { sanitizeLineItemForFirestore, stripUndefinedDeep } from './firestoreSanitizer';
import {
  FIELD_LIMITS,
  type AuditLog,
  type BillingCycle,
  type BillingDocStatus,
  type BillingDocType,
  type BillingDocument,
  type BillingDocumentPayment,
  type BusinessType,
  type CommunicationLog,
  type Customer,
  type CustomerOrder,
  type CustomerType,
  type Debt,
  type DebtPayment,
  type DosageFollowUp,
  type DosageMilestone,
  type DosageMilestoneKey,
  type DosagePlanStatus,
  type DosageReminderEvent,
  type DosageScheduleType,
  type Employee,
  type Expense,
  type ExpenseCategory,
  type ExpensePaymentMethod,
  type FinanceEntry,
  type FollowUpActionCode,
  type FollowUpConversation,
  type FollowUpItem,
  type FollowUpLanguage,
  type FollowUpStatus,
  type FulfilmentMethod,
  type ImportBatch,
  type ImportBatchSnapshot,
  type ImportTemplateType,
  type LineItem,
  type LoginAd,
  type MessageTemplate,
  type MessageTemplateCategory,
  type NoPurchaseFollowUp,
  type OrderStatus,
  type OwnershipTransferRequest,
  type PaymentMethod,
  type PaymentPurpose,
  type PlatformCommChannel,
  type PlatformCommDeliveryStatus,
  type PlatformCommLog,
  type PlatformCommRecipient,
  type PlatformCommRecipientLog,
  type PlatformCommRecipientMethod,
  type PlatformCommTemplate,
  type PlatformCommTemplateCategory,
  type PlatformNotification,
  type PlatformSettings,
  type Product,
  type ProductCost,
  type PublicProduct,
  type Sale,
  type SaleFinancial,
  type SalePaymentRecord,
  type SaleStatus,
  type SavingsAccount,
  type SavingsAccountConfig,
  type SavingsAccountSlotId,
  type SavingsActivity,
  type SavingsTransaction,
  DEFAULT_SAVINGS_ACCOUNTS,
  getConfiguredSavingsAccounts,
  resolveSavingsAccountId,
  type SiteLanguage,
  type SmsCampaign,
  type SmsConfig,
  type StaffInvite,
  type StaffInvitePreview,
  type StaffPermissions,
  type StaffRole,
  type StockMovement,
  type SubscriptionHistoryActionType,
  type SubscriptionHistoryEntry,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type SubscriptionStatus,
  type Supplier,
  type SupplierTransaction,
  type SupportAccessLog,
  type SupportTicket,
  type Tenant,
  type TenantSettings,
  type UserProfile,
  type VatMode,
} from '../types/erp';

function mapDocs<T>(snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }): T[] {
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
}

export const DEFAULT_PLATFORM_SETTINGS: Omit<PlatformSettings, 'id' | 'updatedAt'> = {
  platformName: 'FertiCare ERP',
  platformLogoUrl: '',
  platformDescription: 'Multi-tenant pharmacy, fertility care, and retail management platform.',
  primaryColor: '#0F2557',
  supportPhone: '+255 759 360 235',
  supportEmail: 'mzakiruramadhan95@gmail.com',
  website: '',
  mobileMoneyNumber: '+255 759 360 235',
  mobileMoneyAccountName: 'MZAKIRU RAMADHAN',
  bankAccountNumber: '0152659867500',
  bankName: 'CRDB Bank',
  bankAccountName: 'MZAKIRU RAMADHAN',
  defaultReceiptBranding: 'Powered by FertiCare ERP',
  platformSmsEnabled: false,
  platformSmsSenderId: '',
  platformSmsHasToken: false,
  platformSmsBalance: '',
  platformSmsLastCheckedAt: '',
};

// =========================================================
// AUDIT LOGGING (IMMUTABLE)
// =========================================================

// Active Super Admin support session context (tracks workspace actions in central Super Admin audit log)
let activeSupportSessionTracker: { sessionId: string; tenantId: string } | null = null;

export function setActiveSupportSessionTracker(
  ctx: { sessionId: string; tenantId: string } | null
): void {
  activeSupportSessionTracker = ctx;
}

export async function recordSupportSessionAction(
  sessionId: string,
  actionLabel: string,
  details?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !sessionId || !actionLabel.trim()) return;
  try {
    const idToken = await user.getIdToken();
    await safeFetchJson('/api/admin/support-access/action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        sessionId,
        actionLabel: clampStr(actionLabel, 120),
        details: details ? clampStr(details, 180) : '',
      }),
    });
  } catch {
    // Non-blocking audit trail supplement
  }
}

export async function logAuditEvent(params: {
  tenantId: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const logId = generateSafeId('log');
  const payload: Record<string, unknown> = {
    tenantId: params.tenantId ? sanitizeId(params.tenantId, 't') : '',
    actorUid: user.uid,
    actorEmail: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
    actorName: clampStr(user.displayName || user.email || 'User', FIELD_LIMITS.NAME_MAX),
    action: clampStr(params.action, 80),
    entityType: clampStr(params.entityType, 60),
    entityId: clampStr(params.entityId || '', FIELD_LIMITS.ID_MAX),
    summary: clampStr(params.summary, FIELD_LIMITS.NOTES_MAX),
    createdAt: serverTimestamp(),
  };
  if (params.previousValue) payload.previousValue = clampStr(params.previousValue, FIELD_LIMITS.NOTES_MAX);
  if (params.newValue) payload.newValue = clampStr(params.newValue, FIELD_LIMITS.NOTES_MAX);

  try {
    await setDoc(doc(db, 'auditLogs', logId), payload);
    if (params.tenantId) {
      await setDoc(doc(db, 'tenants', params.tenantId, 'auditLogs', logId), payload);
    }
    if (
      activeSupportSessionTracker &&
      params.tenantId === activeSupportSessionTracker.tenantId &&
      params.action !== 'SUPER_ADMIN_SUPPORT_ENTER' &&
      params.action !== 'SUPER_ADMIN_SUPPORT_EXIT'
    ) {
      void recordSupportSessionAction(
        activeSupportSessionTracker.sessionId,
        params.action,
        params.summary
      );
    }
  } catch {
    // Non-blocking audit write
  }
}

// =========================================================
// PLATFORM SETTINGS
// =========================================================

export async function fetchPlatformSettings(): Promise<PlatformSettings> {
  try {
    const snap = await getDoc(doc(db, 'platformSettings', 'default'));
    if (!snap.exists()) {
      return { id: 'default', ...DEFAULT_PLATFORM_SETTINGS, updatedAt: null };
    }
    return {
      id: snap.id,
      ...DEFAULT_PLATFORM_SETTINGS,
      ...snap.data(),
    } as PlatformSettings;
  } catch {
    return { id: 'default', ...DEFAULT_PLATFORM_SETTINGS, updatedAt: null };
  }
}

export async function savePlatformSettings(
  data: Partial<Omit<PlatformSettings, 'id' | 'updatedAt'>>
): Promise<void> {
  const path = 'platformSettings/default';
  try {
    const current = await fetchPlatformSettings();
    const merged = {
      platformName: clampStr(data.platformName ?? current.platformName, FIELD_LIMITS.NAME_MAX),
      platformLogoUrl: clampStr(data.platformLogoUrl ?? current.platformLogoUrl, FIELD_LIMITS.MEDIA_DATA_MAX),
      platformDescription: clampStr(data.platformDescription ?? current.platformDescription, 500),
      primaryColor: clampStr(data.primaryColor ?? current.primaryColor, 32),
      supportPhone: clampStr(data.supportPhone ?? current.supportPhone, FIELD_LIMITS.PHONE_MAX),
      supportEmail: clampStr(data.supportEmail ?? current.supportEmail, FIELD_LIMITS.EMAIL_MAX),
      website: clampStr(data.website ?? current.website, FIELD_LIMITS.EMAIL_MAX),
      mobileMoneyNumber: clampStr(data.mobileMoneyNumber ?? current.mobileMoneyNumber, 60),
      mobileMoneyAccountName: clampStr(data.mobileMoneyAccountName ?? current.mobileMoneyAccountName, FIELD_LIMITS.NAME_MAX),
      bankAccountNumber: clampStr(data.bankAccountNumber ?? current.bankAccountNumber, 80),
      bankName: clampStr(data.bankName ?? current.bankName, 100),
      bankAccountName: clampStr(data.bankAccountName ?? current.bankAccountName, FIELD_LIMITS.NAME_MAX),
      defaultReceiptBranding: clampStr(data.defaultReceiptBranding ?? current.defaultReceiptBranding, 200),
      platformSmsEnabled: Boolean(data.platformSmsEnabled ?? current.platformSmsEnabled),
      platformSmsSenderId: clampStr(data.platformSmsSenderId ?? current.platformSmsSenderId, 40),
      platformSmsHasToken: Boolean(data.platformSmsHasToken ?? current.platformSmsHasToken),
      platformSmsBalance: clampStr(data.platformSmsBalance ?? current.platformSmsBalance, 80),
      platformSmsLastCheckedAt: clampStr(data.platformSmsLastCheckedAt ?? current.platformSmsLastCheckedAt, 60),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'platformSettings', 'default'), merged);
    await logAuditEvent({
      tenantId: '',
      action: 'UPDATE_PLATFORM_SETTINGS',
      entityType: 'platformSettings',
      entityId: 'default',
      summary: `Updated platform settings (${merged.platformName})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// =========================================================
// TENANT & USER MANAGEMENT
// =========================================================

export async function createTenantShop(params: {
  name: string;
  tagline?: string;
  businessType: BusinessType;
  phone: string;
  whatsappPhone?: string;
  email?: string;
  address: string;
  region?: string;
  district?: string;
  currency: string;
  isPublicStorefront: boolean;
  ownerName: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in to create a shop.');
  const tenantId = generateSafeId('shop');
  const path = `tenants/${tenantId}`;
  const trialExpires = Timestamp.fromMillis(Date.now() + 14 * 86_400_000);

  try {
    await setDoc(doc(db, 'tenants', tenantId), {
      name: clampStr(params.name, FIELD_LIMITS.NAME_MAX),
      tagline: clampStr(params.tagline || '', 180),
      businessType: params.businessType,
      ownerId: user.uid,
      ownerName: clampStr(params.ownerName || user.displayName || 'Shop Owner', FIELD_LIMITS.NAME_MAX),
      phone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX),
      whatsappPhone: clampStr(params.whatsappPhone || params.phone, FIELD_LIMITS.PHONE_MAX),
      email: clampStr(params.email || user.email || '', FIELD_LIMITS.EMAIL_MAX),
      website: '',
      address: clampStr(params.address, FIELD_LIMITS.ADDRESS_MAX),
      region: clampStr(params.region || '', 80),
      district: clampStr(params.district || '', 80),
      openingHours: 'Mon – Sat · 8:00 – 18:00',
      fulfilmentMethod: 'both',
      showContactPublicly: true,
      servicesOffered: ['Over-the-counter medicines'],
      isVerified: false,
      maxStaffAccounts: 5,
      currency: clampStr(params.currency || 'TZS', FIELD_LIMITS.CURRENCY_MAX).toUpperCase(),
      logoUrl: '',
      isPublicStorefront: Boolean(params.isPublicStorefront),
      subscriptionPlanId: 'trial_14d',
      subscriptionPlanName: '14-Day Free Trial',
      subscriptionStatus: 'trial',
      subscriptionStartAt: serverTimestamp(),
      subscriptionExpiresAt: trialExpires,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const existingUserSnap = await getDoc(doc(db, 'users', user.uid)).catch(() => null);
    const existingUserData = existingUserSnap?.exists() ? existingUserSnap.data() : null;
    const existingAuthIds = Array.isArray(existingUserData?.authorizedTenantIds)
      ? (existingUserData.authorizedTenantIds as string[]).filter((id) => typeof id === 'string' && id.trim())
      : [];
    const prevTenantId =
      typeof existingUserData?.tenantId === 'string' && existingUserData.tenantId.trim()
        ? existingUserData.tenantId.trim()
        : '';
    const mergedAuthIds = Array.from(
      new Set([tenantId, ...(prevTenantId ? [prevTenantId] : []), ...existingAuthIds])
    ).slice(0, 50);
    const preservedRole = existingUserData?.role === 'super_admin' ? 'super_admin' : 'shop_owner';

    await updateDoc(doc(db, 'users', user.uid), {
      role: preservedRole,
      tenantId,
      authorizedTenantIds: mergedAuthIds,
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'tenants', tenantId, 'settings', 'default'), {
      tenantId,
      whatsappProvider: 'wa_me_direct',
      whatsappPhoneNumberId: '',
      whatsappBusinessAccountId: '',
      senderDisplayName: clampStr(params.name, FIELD_LIMITS.NAME_MAX),
      receiptFooter: 'Thank you for choosing us. Get well and stay healthy.',
      defaultTaxRate: 0,
      followUpDays: 14,
      updatedAt: serverTimestamp(),
    });

    await logAuditEvent({
      tenantId,
      action: 'CREATE_TENANT',
      entityType: 'tenant',
      entityId: tenantId,
      summary: `Registered shop "${params.name}" (${params.businessType})`,
    });

    return tenantId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function adminCreatePharmacy(params: {
  name: string;
  tagline?: string;
  businessType: BusinessType;
  ownerId: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  region?: string;
  district?: string;
  currency: string;
  isPublicStorefront: boolean;
  isVerified: boolean;
  maxStaffAccounts: number;
  subscriptionStatus: SubscriptionStatus;
  subscriptionPlanId: string;
  subscriptionPlanName: string;
  durationDays: number;
}): Promise<string> {
  const tenantId = generateSafeId('shop');
  const path = `tenants/${tenantId}`;
  const expiresAt = Timestamp.fromMillis(Date.now() + Math.max(1, params.durationDays) * 86_400_000);

  try {
    await setDoc(doc(db, 'tenants', tenantId), {
      name: clampStr(params.name, FIELD_LIMITS.NAME_MAX),
      tagline: clampStr(params.tagline || '', 180),
      businessType: params.businessType,
      ownerId: sanitizeId(params.ownerId, 'owner'),
      ownerName: clampStr(params.ownerName, FIELD_LIMITS.NAME_MAX),
      phone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX),
      whatsappPhone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX),
      email: clampStr(params.email, FIELD_LIMITS.EMAIL_MAX),
      website: '',
      address: clampStr(params.address, FIELD_LIMITS.ADDRESS_MAX),
      region: clampStr(params.region || '', 80),
      district: clampStr(params.district || '', 80),
      openingHours: 'Mon – Sat · 8:00 – 18:00',
      fulfilmentMethod: 'both',
      showContactPublicly: true,
      servicesOffered: ['Over-the-counter medicines'],
      isVerified: Boolean(params.isVerified),
      maxStaffAccounts: Math.max(1, Math.min(10000, Math.round(params.maxStaffAccounts || 5))),
      currency: clampStr(params.currency || 'TZS', FIELD_LIMITS.CURRENCY_MAX).toUpperCase(),
      logoUrl: '',
      isPublicStorefront: Boolean(params.isPublicStorefront),
      subscriptionPlanId: clampStr(params.subscriptionPlanId || 'trial_14d', 128),
      subscriptionPlanName: clampStr(params.subscriptionPlanName || 'Monthly', 80),
      subscriptionStatus: params.subscriptionStatus,
      subscriptionStartAt: serverTimestamp(),
      subscriptionExpiresAt: expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await logAuditEvent({
      tenantId,
      action: 'ADMIN_CREATE_PHARMACY',
      entityType: 'tenant',
      entityId: tenantId,
      summary: `Platform admin registered pharmacy "${params.name}"`,
    });
    return tenantId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTenantProfile(
  tenantId: string,
  updates: {
    name: string;
    tagline?: string;
    businessType: BusinessType;
    ownerName: string;
    phone: string;
    whatsappPhone?: string;
    email?: string;
    website?: string;
    address: string;
    region?: string;
    district?: string;
    openingHours?: string;
    fulfilmentMethod?: FulfilmentMethod;
    showContactPublicly?: boolean;
    servicesOffered?: string[];
    currency: string;
    logoUrl: string;
    isPublicStorefront: boolean;
  }
): Promise<void> {
  const path = `tenants/${tenantId}`;
  try {
    const patch: Record<string, unknown> = {
      name: clampStr(updates.name, FIELD_LIMITS.NAME_MAX),
      businessType: updates.businessType,
      ownerName: clampStr(updates.ownerName, FIELD_LIMITS.NAME_MAX),
      phone: clampStr(updates.phone, FIELD_LIMITS.PHONE_MAX),
      address: clampStr(updates.address, FIELD_LIMITS.ADDRESS_MAX),
      currency: clampStr(updates.currency, FIELD_LIMITS.CURRENCY_MAX).toUpperCase(),
      logoUrl: clampStr(updates.logoUrl, FIELD_LIMITS.MEDIA_DATA_MAX),
      isPublicStorefront: Boolean(updates.isPublicStorefront),
      updatedAt: serverTimestamp(),
    };
    if (updates.tagline !== undefined) patch.tagline = clampStr(updates.tagline, 180);
    if (updates.whatsappPhone !== undefined) patch.whatsappPhone = clampStr(updates.whatsappPhone, FIELD_LIMITS.PHONE_MAX);
    if (updates.email !== undefined) patch.email = clampStr(updates.email, FIELD_LIMITS.EMAIL_MAX);
    if (updates.website !== undefined) patch.website = clampStr(updates.website, FIELD_LIMITS.EMAIL_MAX);
    if (updates.region !== undefined) patch.region = clampStr(updates.region, 80);
    if (updates.district !== undefined) patch.district = clampStr(updates.district, 80);
    if (updates.openingHours !== undefined) patch.openingHours = clampStr(updates.openingHours, 120);
    if (updates.fulfilmentMethod !== undefined) patch.fulfilmentMethod = updates.fulfilmentMethod;
    if (updates.showContactPublicly !== undefined) patch.showContactPublicly = Boolean(updates.showContactPublicly);
    if (updates.servicesOffered !== undefined) patch.servicesOffered = updates.servicesOffered.slice(0, 20);

    await updateDoc(doc(db, 'tenants', tenantId), patch);
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_SHOP_SETTINGS',
      entityType: 'tenant',
      entityId: tenantId,
      summary: `Updated shop profile & marketplace settings for "${updates.name}"`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function adminUpdateTenantFull(
  tenantId: string,
  updates: {
    name?: string;
    phone?: string;
    address?: string;
    logoUrl?: string;
    isVerified?: boolean;
    maxStaffAccounts?: number;
    isPublicStorefront?: boolean;
    businessType?: BusinessType;
    enabledModules?: string[];
    departments?: string[];
  }
): Promise<void> {
  const path = `tenants/${tenantId}`;
  try {
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) patch.name = clampStr(updates.name, FIELD_LIMITS.NAME_MAX);
    if (updates.phone !== undefined) patch.phone = clampStr(updates.phone, FIELD_LIMITS.PHONE_MAX);
    if (updates.address !== undefined) patch.address = clampStr(updates.address, FIELD_LIMITS.ADDRESS_MAX);
    if (updates.logoUrl !== undefined) patch.logoUrl = clampStr(updates.logoUrl, FIELD_LIMITS.MEDIA_DATA_MAX);
    if (updates.isVerified !== undefined) patch.isVerified = Boolean(updates.isVerified);
    if (updates.maxStaffAccounts !== undefined) {
      patch.maxStaffAccounts = Math.max(1, Math.min(10000, Math.round(updates.maxStaffAccounts)));
    }
    if (updates.isPublicStorefront !== undefined) patch.isPublicStorefront = Boolean(updates.isPublicStorefront);
    if (updates.businessType !== undefined) patch.businessType = updates.businessType;
    if (updates.enabledModules !== undefined) patch.enabledModules = updates.enabledModules.slice(0, 30);
    if (updates.departments !== undefined) patch.departments = updates.departments.slice(0, 30);

    await updateDoc(doc(db, 'tenants', tenantId), patch);
    await logAuditEvent({
      tenantId,
      action: 'ADMIN_UPDATE_TENANT',
      entityType: 'tenant',
      entityId: tenantId,
      summary: `Platform admin updated tenant${updates.businessType ? ` (industry=${updates.businessType})` : ''}${updates.isVerified !== undefined ? ` (verified=${updates.isVerified})` : ''}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchTenantSettings(tenantId: string): Promise<TenantSettings | null> {
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId, 'settings', 'default'));
    if (!snap.exists()) return null;
    return { id: snap.id, ...snap.data() } as TenantSettings;
  } catch {
    return null;
  }
}

export async function saveTenantSettings(
  tenantId: string,
  data: Omit<TenantSettings, 'id' | 'tenantId' | 'updatedAt'>
): Promise<void> {
  const path = `tenants/${tenantId}/settings/default`;
  try {
    const cleanHidden = Array.isArray(data.hiddenExpenseCategories)
      ? Array.from(new Set(data.hiddenExpenseCategories.map((c) => clampStr(String(c || '').trim(), 80)).filter(Boolean))).slice(0, 50)
      : [];
    const normalizedAccounts: SavingsAccountConfig[] = getConfiguredSavingsAccounts(
      data.savingsAccounts
    ).map((acc, idx) => ({
      id: (['account_1', 'account_2', 'account_3'][idx] as SavingsAccountSlotId),
      name: clampStr(acc.name || DEFAULT_SAVINGS_ACCOUNTS[idx].name, 80),
      description: clampStr(acc.description || '', 200),
    }));
    const payload: Record<string, unknown> = {
      tenantId,
      whatsappProvider: data.whatsappProvider,
      whatsappPhoneNumberId: clampStr(data.whatsappPhoneNumberId, FIELD_LIMITS.NAME_MAX),
      whatsappBusinessAccountId: clampStr(data.whatsappBusinessAccountId, FIELD_LIMITS.NAME_MAX),
      senderDisplayName: clampStr(data.senderDisplayName, FIELD_LIMITS.NAME_MAX),
      receiptFooter: clampStr(data.receiptFooter, 300),
      defaultTaxRate: Math.min(100, clampNonNeg(data.defaultTaxRate)),
      followUpDays: Math.min(365, Math.max(0, Math.round(Number(data.followUpDays) || 0))),
      showOutOfStock: Boolean(data.showOutOfStock),
      hiddenExpenseCategories: cleanHidden,
      savingsAccounts: normalizedAccounts,
      updatedAt: serverTimestamp(),
    };
    if (data.dosageReminderMode === 'automatic' || data.dosageReminderMode === 'admin_approval') {
      payload.dosageReminderMode = data.dosageReminderMode;
    }
    if (data.dosageDefaultLanguage === 'sw' || data.dosageDefaultLanguage === 'en') {
      payload.dosageDefaultLanguage = data.dosageDefaultLanguage;
    }
    if (data.aiKnowledge && typeof data.aiKnowledge === 'object') {
      const k = data.aiKnowledge;
      payload.aiKnowledge = {
        businessDescription: clampStr(k.businessDescription || '', 1200),
        productsAndCategories: clampStr(k.productsAndCategories || '', 1200),
        operatingProcedures: clampStr(k.operatingProcedures || '', 1200),
        customerServiceGuidelines: clampStr(k.customerServiceGuidelines || '', 1000),
        pricingPolicies: clampStr(k.pricingPolicies || '', 1000),
        salesProcedures: clampStr(k.salesProcedures || '', 1000),
        stockManagementProcedures: clampStr(k.stockManagementProcedures || '', 1000),
        staffResponsibilities: clampStr(k.staffResponsibilities || '', 1000),
        faqs: clampStr(k.faqs || '', 1500),
        customInstructions: clampStr(k.customInstructions || '', 1200),
        preferredLanguage:
          k.preferredLanguage === 'sw' || k.preferredLanguage === 'en' || k.preferredLanguage === 'bilingual'
            ? k.preferredLanguage
            : 'bilingual',
        additionalInfo: clampStr(k.additionalInfo || '', 1200),
        updatedAtIso: new Date().toISOString(),
        updatedByEmail: clampStr(auth.currentUser?.email || k.updatedByEmail || '', 200),
      };
    }
    await setDoc(doc(db, 'tenants', tenantId, 'settings', 'default'), payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveDosageReminderSettings(
  tenantId: string,
  currentSettings: TenantSettings | null,
  dosageReminderMode: 'admin_approval' | 'automatic',
  dosageDefaultLanguage: FollowUpLanguage = 'sw'
): Promise<void> {
  const path = `tenants/${tenantId}/settings/default`;
  try {
    const existing = currentSettings || (await fetchTenantSettings(tenantId));
    await setDoc(
      doc(db, 'tenants', tenantId, 'settings', 'default'),
      {
        tenantId,
        whatsappProvider: existing?.whatsappProvider || 'wa_me_direct',
        whatsappPhoneNumberId: clampStr(existing?.whatsappPhoneNumberId || '', FIELD_LIMITS.NAME_MAX),
        whatsappBusinessAccountId: clampStr(existing?.whatsappBusinessAccountId || '', FIELD_LIMITS.NAME_MAX),
        senderDisplayName: clampStr(existing?.senderDisplayName || '', FIELD_LIMITS.NAME_MAX),
        receiptFooter: clampStr(existing?.receiptFooter || '', 300),
        defaultTaxRate: Math.min(100, clampNonNeg(existing?.defaultTaxRate || 0)),
        followUpDays: Math.min(365, Math.max(0, Math.round(Number(existing?.followUpDays ?? 30) || 0))),
        dosageReminderMode,
        dosageDefaultLanguage,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_DOSAGE_REMINDER_MODE',
      entityType: 'settings',
      entityId: 'default',
      previousValue: existing?.dosageReminderMode || 'admin_approval',
      newValue: `${dosageReminderMode} (defaultLang=${dosageDefaultLanguage})`,
      summary: `Set Supplement Shop dosage reminder mode to ${dosageReminderMode === 'automatic' ? 'Mode A (Automatic NextSMS)' : 'Mode B (Admin Approval Queue)'}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// =========================================================
// PRODUCTS, ADMIN-ONLY PRODUCT COSTS & PUBLIC PROJECTION
// =========================================================

export async function listProducts(tenantId: string, maxRows = 1000): Promise<Product[]> {
  const path = `tenants/${tenantId}/products`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'products'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<Product>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// STRICTLY OWNER & SUPER ADMIN ONLY
export async function listProductCosts(tenantId: string, maxRows = 1000): Promise<ProductCost[]> {
  const path = `tenants/${tenantId}/productCosts`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'productCosts'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<ProductCost>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveProductCost(
  tenantId: string,
  productId: string,
  buyingPrice: number,
  suggestedBuyingPrice: number
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const path = `tenants/${tenantId}/productCosts/${productId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'productCosts', productId), {
      tenantId,
      productId,
      buyingPrice: clampNonNeg(buyingPrice),
      suggestedBuyingPrice: clampNonNeg(suggestedBuyingPrice),
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// Customer-safe public marketplace catalog (NEVER exposes buying prices)
export async function listPublicProductsForShop(tenantId: string, maxRows = 200): Promise<PublicProduct[]> {
  try {
    const q = query(collection(db, 'tenants', tenantId, 'publicProducts'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<PublicProduct>(snap);
  } catch {
    return [];
  }
}

// Public landing & multi-shop marketplace query across all participating shops (zero PII / zero buying prices)
export async function listAllPublicMarketplaceProducts(maxRows = 240): Promise<PublicProduct[]> {
  try {
    const q = query(
      collectionGroup(db, 'publicProducts'),
      where('sellingPrice', '>=', 0),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return mapDocs<PublicProduct>(snap);
  } catch {
    return [];
  }
}

export async function syncPublicProductDoc(
  tenant: Pick<Tenant, 'id' | 'name' | 'currency'>,
  product: {
    id: string;
    sku: string;
    name: string;
    brandName?: string;
    genericName?: string;
    strength?: string;
    dosageForm?: string;
    packaging?: string;
    category: string;
    description: string;
    intendedUse?: string;
    dosageInfo?: string;
    precautions?: string;
    imageUrl?: string;
    sellingPrice: number;
    stockQuantity: number;
    unit: string;
    isPublic: boolean;
    isVisible?: boolean;
    requiresPrescription?: boolean;
    hideWhenOutOfStock?: boolean;
    showOutOfStock?: boolean;
  }
): Promise<void> {
  const pubRef = doc(db, 'tenants', tenant.id, 'publicProducts', product.id);
  const cleanStock = Math.max(0, Math.floor(Number(product.stockQuantity) || 0));
  const visible = product.isVisible !== undefined ? Boolean(product.isVisible) : Boolean(product.isPublic);
  const shouldPublish = Boolean(product.isPublic) && visible && !(product.hideWhenOutOfStock && cleanStock <= 0);
  if (!shouldPublish) {
    try {
      await deleteDoc(pubRef);
    } catch {
      // May not exist
    }
    return;
  }
  const safeTenantName = clampStr(tenant.name?.trim() || 'Shop', FIELD_LIMITS.NAME_MAX);
  const safeCurrency = clampStr((tenant.currency || 'TZS').trim().length >= 3 ? tenant.currency.trim() : 'TZS', FIELD_LIMITS.CURRENCY_MAX);
  await setDoc(pubRef, {
    productId: product.id,
    tenantId: tenant.id,
    tenantName: safeTenantName,
    sku: clampStr(product.sku || '', FIELD_LIMITS.SKU_MAX),
    name: clampStr(product.name?.trim() || 'Item', FIELD_LIMITS.PRODUCT_NAME_MAX),
    brandName: clampStr(product.brandName || '', FIELD_LIMITS.NAME_MAX),
    genericName: clampStr(product.genericName || '', FIELD_LIMITS.NAME_MAX),
    strength: clampStr(product.strength || '', 80),
    dosageForm: clampStr(product.dosageForm || '', 80),
    packaging: clampStr(product.packaging || '', 100),
    category: clampStr(product.category?.trim() || 'Other', FIELD_LIMITS.CATEGORY_MAX),
    description: clampStr(product.description || '', FIELD_LIMITS.LONG_NOTES_MAX),
    ...(product.intendedUse ? { intendedUse: clampStr(product.intendedUse, 500) } : {}),
    ...(product.dosageInfo ? { dosageInfo: clampStr(product.dosageInfo, 400) } : {}),
    ...(product.precautions ? { precautions: clampStr(product.precautions, 500) } : {}),
    imageUrl: clampStr(product.imageUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
    sellingPrice: clampNonNeg(product.sellingPrice),
    currency: safeCurrency,
    // STRICT: Never mark 0-stock items as available!
    isAvailable: cleanStock > 0,
    availableStock: cleanStock,
    requiresPrescription: Boolean(product.requiresPrescription),
    unit: clampStr(product.unit?.trim() || 'pcs', 32),
    updatedAt: serverTimestamp(),
  });
}

const SAFE_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

async function ensureVerifiedAuthUser() {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to manage products.');
  if (!user.emailVerified) {
    throw new Error('Please verify your email address before creating or editing products.');
  }
  try {
    const tokenResult = await user.getIdTokenResult();
    if (tokenResult?.claims?.email_verified !== true) {
      await user.getIdToken(true);
    }
  } catch {
    await user.getIdToken(true).catch(() => {});
  }
  return user;
}

export async function createProduct(
  tenantId: string,
  input: {
    id?: string;
    sku: string;
    name: string;
    brandName?: string;
    genericName?: string;
    strength?: string;
    dosageForm?: string;
    packaging?: string;
    category: string;
    description: string;
    intendedUse?: string;
    dosageInfo?: string;
    precautions?: string;
    imageUrl?: string;
    purchasePrice: number;
    suggestedBuyingPrice?: number;
    sellingPrice: number;
    stockQuantity: number;
    lowStockThreshold: number;
    expiryDate: string;
    unit: string;
    isPublic: boolean;
    isVisible?: boolean;
    isMapped?: boolean;
    mappedCatalogCode?: string;
    requiresPrescription?: boolean;
    hideWhenOutOfStock?: boolean;
    showOutOfStock?: boolean;
    batchNumber?: string;
    manufacturer?: string;
    barcode?: string;
    storageRequirements?: string;
    supplierName?: string;
    defaultFollowUpIntervalDays?: number;
    defaultFollowUpDays?: number[];
    defaultFollowUpRecurring?: boolean;
    followUpInstructions?: string;
  },
  options?: { isOwnerOrAdmin?: boolean; tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'> }
): Promise<string> {
  const user = await ensureVerifiedAuthUser();
  const cleanTenantId = String(tenantId || '').trim();
  if (!SAFE_DOC_ID_RE.test(cleanTenantId)) {
    throw new Error('Invalid shop workspace identifier. Please reload your shop dashboard and try again.');
  }

  const productId = input.id ? sanitizeId(input.id, 'prod') : generateSafeId('prod');
  const productPath = `tenants/${cleanTenantId}/products/${productId}`;
  const isOwnerOrAdmin = Boolean(options?.isOwnerOrAdmin);
  const safeSku = clampStr((input.sku || '').trim() || productId.toUpperCase(), FIELD_LIMITS.SKU_MAX) || productId.toUpperCase().slice(0, FIELD_LIMITS.SKU_MAX);
  const safeName = clampStr((input.name || '').trim() || 'Product', FIELD_LIMITS.PRODUCT_NAME_MAX) || 'Product';
  const safeCategory = clampStr((input.category || '').trim() || 'Other', FIELD_LIMITS.CATEGORY_MAX) || 'Other';
  const safeUnit = clampStr((input.unit || '').trim() || 'pcs', 32) || 'pcs';
  const safeVisible = input.isVisible !== undefined ? Boolean(input.isVisible) : Boolean(input.isPublic);
  const safeStockQty = clampNonNeg(input.stockQuantity);
  const safeActorName =
    clampStr((user.displayName || '').trim() || (user.email || '').trim() || 'Staff', FIELD_LIMITS.NAME_MAX) ||
    'Staff';

  // 1. Create internal product document (purchasePrice is always 0 on /products; owner buying cost goes to /productCosts)
  const productDoc: Record<string, unknown> = {
    tenantId: cleanTenantId,
    sku: safeSku,
    name: safeName,
    category: safeCategory,
    description: clampStr(input.description || '', FIELD_LIMITS.LONG_NOTES_MAX),
    purchasePrice: 0,
    sellingPrice: clampNonNeg(input.sellingPrice),
    stockQuantity: safeStockQty,
    lowStockThreshold: clampNonNeg(input.lowStockThreshold),
    expiryDate: clampStr(input.expiryDate || '', 32),
    unit: safeUnit,
    isPublic: Boolean(input.isPublic),
    isVisible: safeVisible,
    isMapped: Boolean(input.isMapped || (input.mappedCatalogCode && input.mappedCatalogCode.trim().length > 0)),
    requiresPrescription: Boolean(input.requiresPrescription),
    hideWhenOutOfStock: Boolean(input.hideWhenOutOfStock),
    showOutOfStock: input.showOutOfStock !== undefined ? Boolean(input.showOutOfStock) : false,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const optStrFields: Array<[string, string | undefined, number]> = [
    ['brandName', input.brandName, FIELD_LIMITS.NAME_MAX],
    ['genericName', input.genericName, FIELD_LIMITS.NAME_MAX],
    ['strength', input.strength, 80],
    ['dosageForm', input.dosageForm, 80],
    ['packaging', input.packaging, 100],
    ['intendedUse', input.intendedUse, 500],
    ['dosageInfo', input.dosageInfo, 400],
    ['precautions', input.precautions, 500],
    ['imageUrl', input.imageUrl, FIELD_LIMITS.MEDIA_DATA_MAX],
    ['mappedCatalogCode', input.mappedCatalogCode, 80],
    ['batchNumber', input.batchNumber, 80],
    ['manufacturer', input.manufacturer, 140],
    ['barcode', input.barcode, 80],
    ['storageRequirements', input.storageRequirements, 160],
    ['supplierName', input.supplierName, 140],
    ['followUpInstructions', input.followUpInstructions, 400],
  ];
  for (const [key, rawVal, maxLen] of optStrFields) {
    const cleaned = clampStr(rawVal || '', maxLen);
    if (cleaned) {
      productDoc[key] = cleaned;
    }
  }
  if (typeof input.defaultFollowUpIntervalDays === 'number' && input.defaultFollowUpIntervalDays >= 1) {
    productDoc.defaultFollowUpIntervalDays = Math.min(180, Math.round(input.defaultFollowUpIntervalDays));
  }
  if (Array.isArray(input.defaultFollowUpDays) && input.defaultFollowUpDays.length > 0) {
    const cleanDays = Array.from(
      new Set(
        input.defaultFollowUpDays
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365)
      )
    )
      .sort((a, b) => a - b)
      .slice(0, 12);
    if (cleanDays.length > 0) {
      productDoc.defaultFollowUpDays = cleanDays;
    }
  }
  if (input.defaultFollowUpRecurring !== undefined) {
    productDoc.defaultFollowUpRecurring = Boolean(input.defaultFollowUpRecurring);
  }

  try {
    await setDoc(doc(db, 'tenants', cleanTenantId, 'products', productId), productDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, productPath);
  }

  // 2. Owner/Admin-only buying cost record (strictly isolated in /productCosts)
  if (isOwnerOrAdmin) {
    await saveProductCost(
      cleanTenantId,
      productId,
      clampNonNeg(input.purchasePrice),
      clampNonNeg(input.suggestedBuyingPrice ?? input.purchasePrice)
    );
  }

  // 3. Customer-safe public marketplace projection (non-fatal)
  if (options?.tenantMeta) {
    try {
      await syncPublicProductDoc(options.tenantMeta, {
        id: productId,
        sku: safeSku,
        name: safeName,
        brandName: input.brandName,
        genericName: input.genericName,
        strength: input.strength,
        dosageForm: input.dosageForm,
        packaging: input.packaging,
        category: safeCategory,
        description: input.description || '',
        intendedUse: input.intendedUse,
        dosageInfo: input.dosageInfo,
        precautions: input.precautions,
        imageUrl: input.imageUrl,
        sellingPrice: input.sellingPrice,
        stockQuantity: safeStockQty,
        unit: safeUnit,
        isPublic: input.isPublic,
        isVisible: safeVisible,
        requiresPrescription: input.requiresPrescription,
        hideWhenOutOfStock: input.hideWhenOutOfStock,
        showOutOfStock: input.showOutOfStock !== undefined ? Boolean(input.showOutOfStock) : false,
      });
    } catch (syncErr) {
      console.warn('[syncPublicProductDoc] non-fatal sync warning on create:', syncErr);
    }
  }

  // 4. Initial opening stock ledger entry (exact path reporting if denied)
  if (safeStockQty > 0) {
    const movId = generateSafeId('mov');
    const movPath = `tenants/${cleanTenantId}/stockMovements/${movId}`;
    try {
      await setDoc(doc(db, 'tenants', cleanTenantId, 'stockMovements', movId), {
        tenantId: cleanTenantId,
        productId,
        productName: safeName,
        type: 'in',
        quantityChange: safeStockQty,
        previousStock: 0,
        newStock: safeStockQty,
        reason: 'Initial opening stock',
        ...(input.batchNumber?.trim() ? { batchNumber: clampStr(input.batchNumber, 80) } : {}),
        ...(input.expiryDate?.trim() ? { expiryDate: clampStr(input.expiryDate, 32) } : {}),
        performedBy: user.uid,
        performedByName: safeActorName,
        createdAt: serverTimestamp(),
      });
    } catch (movErr) {
      handleFirestoreError(movErr, OperationType.CREATE, movPath);
    }
  }

  await logAuditEvent({
    tenantId: cleanTenantId,
    action: 'CREATE_PRODUCT',
    entityType: 'product',
    entityId: productId,
    summary: `Added product "${safeName}" (Sell: ${input.sellingPrice}, Stock: ${safeStockQty})`,
  });
  return productId;
}

export async function updateProduct(
  tenantId: string,
  productId: string,
  updates: {
    sku: string;
    name: string;
    brandName?: string;
    genericName?: string;
    strength?: string;
    dosageForm?: string;
    packaging?: string;
    category: string;
    description: string;
    intendedUse?: string;
    dosageInfo?: string;
    precautions?: string;
    imageUrl?: string;
    purchasePrice: number;
    suggestedBuyingPrice?: number;
    sellingPrice: number;
    stockQuantity: number;
    lowStockThreshold: number;
    expiryDate: string;
    unit: string;
    isPublic: boolean;
    isVisible?: boolean;
    isMapped?: boolean;
    mappedCatalogCode?: string;
    requiresPrescription?: boolean;
    hideWhenOutOfStock?: boolean;
    showOutOfStock?: boolean;
    batchNumber?: string;
    manufacturer?: string;
    barcode?: string;
    storageRequirements?: string;
    supplierName?: string;
    defaultFollowUpIntervalDays?: number;
    defaultFollowUpDays?: number[];
    defaultFollowUpRecurring?: boolean;
    followUpInstructions?: string;
  },
  options?: {
    isOwnerOrAdmin?: boolean;
    existingPurchasePrice?: number;
    tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>;
  }
): Promise<void> {
  await ensureVerifiedAuthUser();
  const cleanTenantId = String(tenantId || '').trim();
  const cleanProductId = String(productId || '').trim();
  if (!SAFE_DOC_ID_RE.test(cleanTenantId) || !SAFE_DOC_ID_RE.test(cleanProductId)) {
    throw new Error('Invalid product or shop workspace identifier.');
  }

  const productPath = `tenants/${cleanTenantId}/products/${cleanProductId}`;
  const isOwnerOrAdmin = Boolean(options?.isOwnerOrAdmin);
  const safeSku = clampStr((updates.sku || '').trim() || cleanProductId.toUpperCase(), FIELD_LIMITS.SKU_MAX) || cleanProductId.toUpperCase().slice(0, FIELD_LIMITS.SKU_MAX);
  const safeName = clampStr((updates.name || '').trim() || 'Product', FIELD_LIMITS.PRODUCT_NAME_MAX) || 'Product';
  const safeCategory = clampStr((updates.category || '').trim() || 'Other', FIELD_LIMITS.CATEGORY_MAX) || 'Other';
  const safeUnit = clampStr((updates.unit || '').trim() || 'pcs', 32) || 'pcs';
  const safeVisible = updates.isVisible !== undefined ? Boolean(updates.isVisible) : Boolean(updates.isPublic);

  const patch: Record<string, unknown> = {
    sku: safeSku,
    name: safeName,
    brandName: clampStr(updates.brandName || '', FIELD_LIMITS.NAME_MAX),
    genericName: clampStr(updates.genericName || '', FIELD_LIMITS.NAME_MAX),
    strength: clampStr(updates.strength || '', 80),
    dosageForm: clampStr(updates.dosageForm || '', 80),
    packaging: clampStr(updates.packaging || '', 100),
    category: safeCategory,
    description: clampStr(updates.description || '', FIELD_LIMITS.LONG_NOTES_MAX),
    intendedUse: clampStr(updates.intendedUse || '', 500),
    dosageInfo: clampStr(updates.dosageInfo || '', 400),
    precautions: clampStr(updates.precautions || '', 500),
    imageUrl: clampStr(updates.imageUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
    sellingPrice: clampNonNeg(updates.sellingPrice),
    stockQuantity: clampNonNeg(updates.stockQuantity),
    lowStockThreshold: clampNonNeg(updates.lowStockThreshold),
    expiryDate: clampStr(updates.expiryDate || '', 32),
    unit: safeUnit,
    isPublic: Boolean(updates.isPublic),
    isVisible: safeVisible,
    isMapped: Boolean(updates.isMapped || (updates.mappedCatalogCode && updates.mappedCatalogCode.trim().length > 0)),
    mappedCatalogCode: clampStr(updates.mappedCatalogCode || '', 80),
    requiresPrescription: Boolean(updates.requiresPrescription),
    hideWhenOutOfStock: Boolean(updates.hideWhenOutOfStock),
    showOutOfStock: updates.showOutOfStock !== undefined ? Boolean(updates.showOutOfStock) : false,
    batchNumber: clampStr(updates.batchNumber || '', 80),
    manufacturer: clampStr(updates.manufacturer || '', 140),
    barcode: clampStr(updates.barcode || '', 80),
    storageRequirements: clampStr(updates.storageRequirements || '', 160),
    supplierName: clampStr(updates.supplierName || '', 140),
    updatedAt: serverTimestamp(),
  };
  if (updates.followUpInstructions !== undefined) {
    patch.followUpInstructions = clampStr(updates.followUpInstructions || '', 400);
  }
  if (typeof updates.defaultFollowUpIntervalDays === 'number' && updates.defaultFollowUpIntervalDays >= 0) {
    patch.defaultFollowUpIntervalDays = Math.min(180, Math.round(updates.defaultFollowUpIntervalDays));
  }
  if (Array.isArray(updates.defaultFollowUpDays)) {
    patch.defaultFollowUpDays = Array.from(
      new Set(
        updates.defaultFollowUpDays
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365)
      )
    )
      .sort((a, b) => a - b)
      .slice(0, 12);
  }
  if (updates.defaultFollowUpRecurring !== undefined) {
    patch.defaultFollowUpRecurring = Boolean(updates.defaultFollowUpRecurring);
  }
  if (isOwnerOrAdmin) {
    // Zero legacy purchasePrice on /products doc once migrated to /productCosts.
    // Non-owner staff intentionally omit purchasePrice so Firestore leaves existing().purchasePrice untouched.
    patch.purchasePrice = 0;
  }

  try {
    await updateDoc(doc(db, 'tenants', cleanTenantId, 'products', cleanProductId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, productPath);
  }

  if (isOwnerOrAdmin) {
    await saveProductCost(
      cleanTenantId,
      cleanProductId,
      clampNonNeg(updates.purchasePrice),
      clampNonNeg(updates.suggestedBuyingPrice ?? updates.purchasePrice)
    );
  }

  if (options?.tenantMeta) {
    try {
      await syncPublicProductDoc(options.tenantMeta, {
        id: cleanProductId,
        sku: safeSku,
        name: safeName,
        brandName: updates.brandName,
        genericName: updates.genericName,
        strength: updates.strength,
        dosageForm: updates.dosageForm,
        packaging: updates.packaging,
        category: safeCategory,
        description: updates.description || '',
        intendedUse: updates.intendedUse,
        dosageInfo: updates.dosageInfo,
        precautions: updates.precautions,
        imageUrl: updates.imageUrl,
        sellingPrice: updates.sellingPrice,
        stockQuantity: updates.stockQuantity,
        unit: safeUnit,
        isPublic: updates.isPublic,
        isVisible: safeVisible,
        requiresPrescription: updates.requiresPrescription,
        hideWhenOutOfStock: updates.hideWhenOutOfStock,
        showOutOfStock: updates.showOutOfStock !== undefined ? Boolean(updates.showOutOfStock) : false,
      });
    } catch (syncErr) {
      console.warn('[syncPublicProductDoc] non-fatal sync warning on update:', syncErr);
    }
  }

  await logAuditEvent({
    tenantId: cleanTenantId,
    action: 'UPDATE_PRODUCT',
    entityType: 'product',
    entityId: cleanProductId,
    summary: `Updated product "${safeName}" (Sell: ${updates.sellingPrice}, Stock: ${updates.stockQuantity})`,
  });
}

export async function bulkUpdateProductsOutOfStockDisplay(
  tenant: Pick<Tenant, 'id' | 'name' | 'currency'>,
  products: Product[],
  showOutOfStock: boolean
): Promise<void> {
  const CHUNK = 20;
  for (let i = 0; i < products.length; i += CHUNK) {
    const slice = products.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const p of slice) {
      batch.update(doc(db, 'tenants', tenant.id, 'products', p.id), {
        showOutOfStock,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await Promise.all(
      slice.map((p) =>
        syncPublicProductDoc(tenant, {
          ...p,
          showOutOfStock,
        }).catch(() => {})
      )
    );
  }
}

export async function deleteProduct(tenantId: string, productId: string, isOwnerOrAdmin = false): Promise<void> {
  await ensureVerifiedAuthUser();
  const path = `tenants/${tenantId}/products/${productId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'products', productId));
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'publicProducts', productId));
    } catch {
      // ignore if absent
    }
    if (isOwnerOrAdmin) {
      try {
        await deleteDoc(doc(db, 'tenants', tenantId, 'productCosts', productId));
      } catch {
        // ignore if absent
      }
    }
    await logAuditEvent({
      tenantId,
      action: 'DELETE_PRODUCT',
      entityType: 'product',
      entityId: productId,
      summary: `Deleted product ${productId}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function adjustProductStock(
  tenantId: string,
  product: Product,
  params: {
    type: 'in' | 'out' | 'adjustment' | 'return';
    quantity: number;
    reason: string;
  },
  tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const prev = product.stockQuantity;
  let next = prev;
  let delta = 0;

  if (params.type === 'in' || params.type === 'return') {
    delta = clampNonNeg(params.quantity);
    next = prev + delta;
  } else if (params.type === 'out') {
    delta = -clampNonNeg(params.quantity);
    next = Math.max(0, prev + delta);
  } else {
    next = clampNonNeg(params.quantity);
    delta = next - prev;
  }

  const movId = generateSafeId('mov');
  const path = `tenants/${tenantId}/products/${product.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'products', product.id), {
      stockQuantity: next,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
      tenantId,
      productId: product.id,
      productName: clampStr(product.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
      type: params.type,
      quantityChange: delta,
      previousStock: prev,
      newStock: next,
      reason: clampStr(params.reason || 'Stock adjustment', FIELD_LIMITS.ADDRESS_MAX),
      performedBy: user.uid,
      performedByName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    if (tenantMeta) {
      await syncPublicProductDoc(tenantMeta, { ...product, stockQuantity: next });
    }

    await logAuditEvent({
      tenantId,
      action: 'STOCK_ADJUSTMENT',
      entityType: 'product',
      entityId: product.id,
      summary: `Adjusted stock for "${product.name}" (${params.type}: ${delta >= 0 ? '+' : ''}${delta})`,
      previousValue: String(prev),
      newValue: String(next),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listStockMovements(tenantId: string, maxRows = 150): Promise<StockMovement[]> {
  const path = `tenants/${tenantId}/stockMovements`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'stockMovements'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<StockMovement>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// =========================================================
// CUSTOMERS
// =========================================================

export async function listCustomers(tenantId: string, maxRows = 1000): Promise<Customer[]> {
  const path = `tenants/${tenantId}/customers`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'customers'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<Customer>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createCustomer(
  tenantId: string,
  input: {
    id?: string;
    fullName: string;
    phone: string;
    altPhone?: string;
    email: string;
    address: string;
    region?: string;
    district?: string;
    customerType?: CustomerType;
    optOutMarketing?: boolean;
    assignedStaffName?: string;
    notes: string;
    totalPurchases?: number;
    totalDebt?: number;
    lastFollowUpDate?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const customerId = input.id ? sanitizeId(input.id, 'cust') : generateSafeId('cust');
  const path = `tenants/${tenantId}/customers/${customerId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'customers', customerId), {
      tenantId,
      fullName: clampStr(input.fullName, FIELD_LIMITS.NAME_MAX),
      phone: clampStr(input.phone, FIELD_LIMITS.PHONE_MAX),
      altPhone: clampStr(input.altPhone || '', FIELD_LIMITS.PHONE_MAX),
      email: clampStr(input.email, FIELD_LIMITS.EMAIL_MAX),
      address: clampStr(input.address, FIELD_LIMITS.ADDRESS_MAX),
      region: clampStr(input.region || '', 80),
      district: clampStr(input.district || '', 80),
      customerType: input.customerType || 'existing',
      optOutMarketing: Boolean(input.optOutMarketing),
      assignedStaffName: clampStr(input.assignedStaffName || '', FIELD_LIMITS.NAME_MAX),
      archived: false,
      notes: clampStr(input.notes, FIELD_LIMITS.LONG_NOTES_MAX),
      totalPurchases: clampNonNeg(input.totalPurchases ?? 0),
      totalDebt: clampNonNeg(input.totalDebt ?? 0),
      lastFollowUpDate: clampStr(input.lastFollowUpDate ?? '', 32),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return customerId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCustomer(
  tenantId: string,
  customerId: string,
  updates: {
    fullName: string;
    phone: string;
    altPhone?: string;
    email: string;
    address: string;
    region?: string;
    district?: string;
    customerType?: CustomerType;
    optOutMarketing?: boolean;
    assignedStaffName?: string;
    archived?: boolean;
    preferredLanguage?: FollowUpLanguage;
    notes: string;
    lastFollowUpDate: string;
  }
): Promise<void> {
  const path = `tenants/${tenantId}/customers/${customerId}`;
  try {
    const patch: Record<string, unknown> = {
      fullName: clampStr(updates.fullName, FIELD_LIMITS.NAME_MAX),
      phone: clampStr(updates.phone, FIELD_LIMITS.PHONE_MAX),
      email: clampStr(updates.email, FIELD_LIMITS.EMAIL_MAX),
      address: clampStr(updates.address, FIELD_LIMITS.ADDRESS_MAX),
      notes: clampStr(updates.notes, FIELD_LIMITS.LONG_NOTES_MAX),
      lastFollowUpDate: clampStr(updates.lastFollowUpDate, 32),
      updatedAt: serverTimestamp(),
    };
    if (updates.altPhone !== undefined) patch.altPhone = clampStr(updates.altPhone, FIELD_LIMITS.PHONE_MAX);
    if (updates.region !== undefined) patch.region = clampStr(updates.region, 80);
    if (updates.district !== undefined) patch.district = clampStr(updates.district, 80);
    if (updates.customerType !== undefined) patch.customerType = updates.customerType;
    if (updates.optOutMarketing !== undefined) patch.optOutMarketing = Boolean(updates.optOutMarketing);
    if (updates.assignedStaffName !== undefined) patch.assignedStaffName = clampStr(updates.assignedStaffName, FIELD_LIMITS.NAME_MAX);
    if (updates.archived !== undefined) patch.archived = Boolean(updates.archived);
    if (updates.preferredLanguage === 'sw' || updates.preferredLanguage === 'en') {
      patch.preferredLanguage = updates.preferredLanguage;
    }

    await updateDoc(doc(db, 'tenants', tenantId, 'customers', customerId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCustomerPreferredLanguage(
  tenantId: string,
  customerId: string,
  preferredLanguage: FollowUpLanguage
): Promise<void> {
  if (!tenantId || !customerId) return;
  const path = `tenants/${tenantId}/customers/${customerId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'customers', customerId), {
      preferredLanguage,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Supplement Shop Admin/Owner-Only Buying Cost Editor.
 * - Updates or creates ONLY `tenants/{tenantId}/saleFinancials/{saleId}` without creating duplicate sales.
 * - Preserves original saleDate, customer details, quantities, selling prices, payments, and receiptNumber.
 * - Writes an immutable audit log entry with previousValue, newValue, actor, and timestamp.
 */
export async function updateSaleBuyingCosts(
  tenantId: string,
  sale: Sale,
  existingFinancial: SaleFinancial | undefined,
  input: {
    itemCosts: Array<{
      productId: string;
      productName?: string;
      unitCost: number;
      qty: number;
      totalCost: number;
      costMissing?: boolean;
    }>;
    totalCost: number;
    directCost?: number;
    reason: string;
    editorName: string;
  }
): Promise<void> {
  const user = await ensureVerifiedAuthUser();
  const cleanTenantId = String(tenantId || '').trim();
  const cleanSaleId = String(sale.id || '').trim();
  if (!SAFE_DOC_ID_RE.test(cleanTenantId) || !SAFE_DOC_ID_RE.test(cleanSaleId)) {
    throw new Error('Invalid shop or sale identifier.');
  }

  const finPath = `tenants/${cleanTenantId}/saleFinancials/${cleanSaleId}`;
  const safeItemCosts = (input.itemCosts || []).slice(0, 50).map((ic) => {
    const qty = Math.max(0, Number(ic.qty) || 0);
    const unitCost = clampNonNeg(ic.unitCost);
    const totalCost = Math.round(clampNonNeg(ic.totalCost ?? unitCost * qty) * 100) / 100;
    return {
      productId: clampStr(ic.productId || 'item', 128) || 'item',
      productName: clampStr(ic.productName || 'Product', 160),
      unitCost: Math.round(unitCost * 100) / 100,
      qty,
      totalCost,
      costMissing: Boolean(ic.costMissing),
    };
  });

  const safeTotalCost = Math.round(clampNonNeg(input.totalCost) * 100) / 100;
  const safeDirectCost = Math.round(clampNonNeg(input.directCost ?? existingFinancial?.directCost ?? sale.directCost ?? 0) * 100) / 100;
  const grossSales = clampNonNeg(sale.totalAmount);
  const refundAmt = Math.min(grossSales, clampNonNeg(sale.refundAmount || 0));
  const netSales = Math.max(0, Math.round((grossSales - refundAmt) * 100) / 100);
  const nextProfit = Math.round((netSales - safeTotalCost - safeDirectCost) * 100) / 100;
  const missingCount = safeItemCosts.filter((i) => i.costMissing).length;
  const costStatus: 'complete' | 'partial' | 'missing' =
    missingCount === 0 ? 'complete' : missingCount < safeItemCosts.length ? 'partial' : 'missing';
  const nowIso = new Date().toISOString();
  const safeEditorName = clampStr(input.editorName || user.displayName || user.email || 'Admin', FIELD_LIMITS.NAME_MAX);
  const safeReason = clampStr(input.reason || 'Buying cost updated', 300);

  const prevCost = existingFinancial ? clampNonNeg(existingFinancial.totalCost) : clampNonNeg(sale.costOfGoods);
  const prevProfit = existingFinancial ? Number(existingFinancial.profit || 0) : netSales - prevCost - safeDirectCost;

  try {
    const finRef = doc(db, 'tenants', cleanTenantId, 'saleFinancials', cleanSaleId);
    const finSnap = await getDoc(finRef);

    if (finSnap.exists()) {
      await updateDoc(finRef, {
        receiptNumber: clampStr(sale.receiptNumber || cleanSaleId, 64),
        totalCost: safeTotalCost,
        directCost: safeDirectCost,
        totalSales: netSales,
        profit: nextProfit,
        itemCosts: safeItemCosts,
        costStatus,
        missingCostItemCount: missingCount,
        lastCostEditedBy: safeEditorName,
        lastCostEditedByUid: user.uid,
        lastCostEditedAtIso: nowIso,
        lastCostEditReason: safeReason,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(finRef, {
        tenantId: cleanTenantId,
        saleId: cleanSaleId,
        receiptNumber: clampStr(sale.receiptNumber || cleanSaleId, 64),
        totalCost: safeTotalCost,
        directCost: safeDirectCost,
        totalSales: netSales,
        profit: nextProfit,
        itemCosts: safeItemCosts,
        costStatus,
        missingCostItemCount: missingCount,
        lastCostEditedBy: safeEditorName,
        lastCostEditedByUid: user.uid,
        lastCostEditedAtIso: nowIso,
        lastCostEditReason: safeReason,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await logAuditEvent({
      tenantId: cleanTenantId,
      action: 'UPDATE_SALE_BUYING_COST',
      entityType: 'sale',
      entityId: cleanSaleId,
      previousValue: `Cost: ${prevCost}, Profit: ${Math.round(prevProfit)}`,
      newValue: `Cost: ${safeTotalCost}, Profit: ${Math.round(nextProfit)} (${safeReason})`,
      summary: `Updated buying cost on ${sale.receiptNumber} (${sale.customerName}, ${sale.saleDate}) from ${prevCost} to ${safeTotalCost}. Reason: ${safeReason}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, finPath);
  }
}

export async function deleteCustomer(tenantId: string, customerId: string): Promise<void> {
  const path = `tenants/${tenantId}/customers/${customerId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'customers', customerId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// SALES, ADMIN-ONLY SALE FINANCIALS & MULTIPLE PAYMENTS
// =========================================================

export async function listSales(tenantId: string, maxRows = 1000): Promise<Sale[]> {
  const path = `tenants/${tenantId}/sales`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'sales'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<Sale>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// STRICTLY OWNER & SUPER ADMIN ONLY
export async function listSaleFinancials(tenantId: string, maxRows = 1000): Promise<SaleFinancial[]> {
  const path = `tenants/${tenantId}/saleFinancials`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'saleFinancials'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<SaleFinancial>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordSale(
  tenantId: string,
  params: {
    id?: string;
    receiptNumber?: string;
    orderId?: string;
    invoiceId?: string;
    customer?: Customer | null;
    customerNameFallback?: string;
    customerPhone?: string;
    customerLocation?: string;
    items: LineItem[];
    productsMap: Record<string, Product>;
    productCostsMap?: Record<string, ProductCost>;
    isOwnerOrAdmin?: boolean;
    useTransactionItemCosts?: boolean;
    tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>;
    discount: number;
    vatMode?: VatMode;
    vatRate?: number;
    directCost?: number;
    amountPaid: number;
    paymentMethod: PaymentMethod;
    status?: SaleStatus;
    fulfilmentType?: 'collection' | 'delivery';
    deliveryInfo?: string;
    itemsDescription?: string;
    sourceRecordId?: string;
    reviewFlags?: string[];
    notes: string;
    saleDate: string;
    deductStock?: boolean;
    preserveHistoricalFinancials?: {
      totalCost: number;
      totalSales: number;
      profit: number;
      useItemCostPrice: boolean;
    };
  }
): Promise<{ saleId: string; receiptNumber: string; debtId: string; sale: Sale }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (params.items.length === 0 || params.items.length > FIELD_LIMITS.MAX_LINE_ITEMS) {
    throw new Error(`Sales must contain between 1 and ${FIELD_LIMITS.MAX_LINE_ITEMS} items.`);
  }

  const saleId = params.id ? sanitizeId(params.id, 'sale') : generateSafeId('sale');
  const receiptNumber = clampStr(
    params.receiptNumber || generateReceiptNumber('TFC'),
    FIELD_LIMITS.SKU_MAX
  );
  const subtotal = clampNonNeg(params.items.reduce((acc, i) => acc + i.total, 0));
  const discount = Math.min(subtotal, clampNonNeg(params.discount));
  const directCost = clampNonNeg(params.directCost ?? 0);
  const vatMode: VatMode = params.vatMode || 'none';
  const vatCalc = calculateVat(subtotal - discount, vatMode, params.vatRate ?? 18);
  const totalAmount = clampNonNeg(vatCalc.grandTotal);
  const amountPaid = Math.min(totalAmount, clampNonNeg(params.amountPaid));
  const balanceDue = clampNonNeg(totalAmount - amountPaid);
  const paymentStatus: 'paid' | 'partial' | 'unpaid' =
    balanceDue <= 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';

  const soldByName = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const customerId = params.customer?.id || '';
  const customerName = clampStr(
    params.customer?.fullName || params.customerNameFallback || 'Walk-in Customer',
    FIELD_LIMITS.NAME_MAX
  );
  const customerPhone = clampStr(
    params.customerPhone ?? params.customer?.phone ?? '',
    FIELD_LIMITS.PHONE_MAX
  );
  const customerLocation = clampStr(
    params.customerLocation ?? params.customer?.address ?? '',
    FIELD_LIMITS.ADDRESS_MAX
  );
  const cleanSaleDate = clampStr(params.saleDate || todayIsoDate(), 32);

  // Strip costPrice to 0 on staff-visible /sales doc and omit any undefined fields
  const sanitizedItems: LineItem[] = params.items.map((i) =>
    sanitizeLineItemForFirestore(i, { stripCostPrice: true })
  );

  const initialPayments: SalePaymentRecord[] = amountPaid > 0
    ? [{
        amount: amountPaid,
        method: params.paymentMethod,
        reference: receiptNumber,
        paidAt: cleanSaleDate ? `${cleanSaleDate}T12:00:00.000Z` : new Date().toISOString(),
        recordedBy: soldByName,
      }]
    : [];

  const path = `tenants/${tenantId}/sales/${saleId}`;
  try {
    const batch = writeBatch(db);

    const salePayload: Record<string, unknown> = {
      tenantId,
      receiptNumber,
      customerId,
      customerName,
      items: sanitizedItems,
      subtotal,
      discount,
      totalAmount,
      amountPaid,
      balanceDue,
      costOfGoods: 0,
      paymentMethod: params.paymentMethod,
      payments: initialPayments,
      paymentStatus,
      status: params.status || 'completed',
      soldByUid: user.uid,
      soldByName,
      notes: clampStr(params.notes, FIELD_LIMITS.NOTES_MAX),
      saleDate: cleanSaleDate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (vatCalc.vatEnabled) {
      salePayload.vatEnabled = true;
      salePayload.vatMode = vatCalc.vatMode;
      salePayload.vatRate = vatCalc.vatRate;
      salePayload.vatAmount = vatCalc.vatAmount;
    }
    if (customerPhone) salePayload.customerPhone = customerPhone;
    if (customerLocation) salePayload.customerLocation = customerLocation;
    if (directCost > 0) salePayload.directCost = directCost;
    if (params.orderId) salePayload.orderId = sanitizeId(params.orderId, 'ord');
    if (params.invoiceId) salePayload.invoiceId = sanitizeId(params.invoiceId, 'inv');
    if (params.itemsDescription) {
      salePayload.itemsDescription = clampStr(params.itemsDescription, 600);
    }
    if (params.fulfilmentType) {
      salePayload.fulfilmentType = params.fulfilmentType;
    }
    if (params.deliveryInfo) {
      salePayload.deliveryInfo = clampStr(params.deliveryInfo, FIELD_LIMITS.ADDRESS_MAX);
    }
    if (params.sourceRecordId) {
      salePayload.sourceRecordId = clampStr(params.sourceRecordId, 128);
    }
    if (Array.isArray(params.reviewFlags) && params.reviewFlags.length > 0) {
      salePayload.reviewFlags = params.reviewFlags.slice(0, 10).map((f) => clampStr(f, 80));
    }

    batch.set(doc(db, 'tenants', tenantId, 'sales', saleId), stripUndefinedDeep(salePayload));

    // If recorded by Owner/Super Admin or historical import with financials, lock cost & profit snapshot into admin-only /saleFinancials
    if (params.isOwnerOrAdmin || params.preserveHistoricalFinancials) {
      const useItemCost =
        Boolean(params.useTransactionItemCosts) ||
        Boolean(params.preserveHistoricalFinancials?.useItemCostPrice);
      const itemCosts = params.items.map((item) => {
        const costDoc = params.productCostsMap?.[item.productId];
        const prod = params.productsMap[item.productId];
        const unitCost = useItemCost
          ? clampNonNeg(item.costPrice ?? 0)
          : clampNonNeg(costDoc?.buyingPrice ?? item.costPrice ?? prod?.purchasePrice ?? 0);
        return {
          productId: item.productId,
          unitCost,
          qty: item.qty,
          totalCost: clampNonNeg(unitCost * item.qty),
        };
      });
      const computedTotalCost = clampNonNeg(itemCosts.reduce((acc, c) => acc + c.totalCost, 0));
      const finalTotalCost = params.preserveHistoricalFinancials
        ? clampNonNeg(params.preserveHistoricalFinancials.totalCost)
        : computedTotalCost;
      const finalTotalSales = params.preserveHistoricalFinancials
        ? clampNonNeg(params.preserveHistoricalFinancials.totalSales)
        : totalAmount;
      const finalProfit = params.preserveHistoricalFinancials
        ? params.preserveHistoricalFinancials.profit
        : finalTotalSales - finalTotalCost - directCost;

      const finPayload: Record<string, unknown> = {
        tenantId,
        saleId,
        receiptNumber,
        totalCost: finalTotalCost,
        totalSales: finalTotalSales,
        profit: finalProfit,
        itemCosts,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (directCost > 0) finPayload.directCost = directCost;

      batch.set(doc(db, 'tenants', tenantId, 'saleFinancials', saleId), finPayload);
    }

    const updatedProductsForSync: Array<Product & { stockQuantity: number }> = [];
    if (params.deductStock !== false) {
      for (const item of params.items) {
        const prod = params.productsMap[item.productId];
        if (prod) {
          const newStock = Math.max(0, prod.stockQuantity - item.qty);
          batch.update(doc(db, 'tenants', tenantId, 'products', prod.id), {
            stockQuantity: newStock,
            updatedAt: serverTimestamp(),
          });
          updatedProductsForSync.push({ ...prod, stockQuantity: newStock });
          const movId = generateSafeId('mov');
          batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
            tenantId,
            productId: prod.id,
            productName: clampStr(prod.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
            type: 'sale',
            quantityChange: -item.qty,
            previousStock: prod.stockQuantity,
            newStock,
            reason: `Sale ${receiptNumber}`,
            performedBy: user.uid,
            performedByName: soldByName,
            createdAt: serverTimestamp(),
          });
        }
      }
    }

    if (params.customer) {
      batch.update(doc(db, 'tenants', tenantId, 'customers', params.customer.id), {
        totalPurchases: clampNonNeg(params.customer.totalPurchases + totalAmount),
        totalDebt: clampNonNeg(params.customer.totalDebt + balanceDue),
        customerType: 'existing',
        updatedAt: serverTimestamp(),
      });
    }

    let createdDebtId = '';
    if (balanceDue > 0) {
      createdDebtId = generateSafeId('debt');
      const dueDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
      batch.set(doc(db, 'tenants', tenantId, 'debts', createdDebtId), {
        tenantId,
        customerId,
        customerName,
        customerPhone: clampStr(customerPhone || params.customer?.phone || '', FIELD_LIMITS.PHONE_MAX),
        saleId,
        originalAmount: balanceDue,
        amountPaid: 0,
        balance: balanceDue,
        dueDate,
        status: 'open',
        notes: `Balance from receipt ${receiptNumber}`,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    if (params.tenantMeta && updatedProductsForSync.length > 0) {
      await Promise.all(
        updatedProductsForSync.map((p) => syncPublicProductDoc(params.tenantMeta!, p).catch(() => {}))
      );
    }

    if (customerId) {
      autoCloseNoPurchaseFollowUpForCustomer(tenantId, customerId).catch(() => {});
    }

    await logAuditEvent({
      tenantId,
      action: 'RECORD_SALE',
      entityType: 'sale',
      entityId: saleId,
      summary: `Sale ${receiptNumber} for ${customerName} (Total: ${totalAmount}, Paid: ${amountPaid}${vatCalc.vatEnabled ? `, VAT ${vatCalc.vatRate}%: ${vatCalc.vatAmount}` : ''})`,
    });

    const savedSale: Sale = {
      id: saleId,
      tenantId,
      receiptNumber,
      orderId: params.orderId,
      invoiceId: params.invoiceId,
      customerId,
      customerName,
      customerPhone: customerPhone || undefined,
      customerLocation: customerLocation || undefined,
      items: sanitizedItems,
      itemsDescription: params.itemsDescription,
      subtotal,
      discount,
      vatEnabled: vatCalc.vatEnabled || undefined,
      vatMode: vatCalc.vatEnabled ? vatCalc.vatMode : undefined,
      vatRate: vatCalc.vatEnabled ? vatCalc.vatRate : undefined,
      vatAmount: vatCalc.vatEnabled ? vatCalc.vatAmount : undefined,
      directCost: directCost > 0 ? directCost : undefined,
      totalAmount,
      amountPaid,
      balanceDue,
      costOfGoods: 0,
      paymentMethod: params.paymentMethod,
      payments: initialPayments,
      paymentStatus,
      status: params.status || 'completed',
      fulfilmentType: params.fulfilmentType,
      deliveryInfo: params.deliveryInfo,
      soldByUid: user.uid,
      soldByName,
      notes: clampStr(params.notes, FIELD_LIMITS.NOTES_MAX),
      saleDate: cleanSaleDate,
      sourceRecordId: params.sourceRecordId,
      reviewFlags: params.reviewFlags,
      createdAt: null,
      updatedAt: null,
    };

    return { saleId, receiptNumber, debtId: createdDebtId, sale: savedSale };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSaleStatus(
  tenantId: string,
  sale: Sale,
  nextStatus: SaleStatus,
  notes?: string
): Promise<void> {
  const path = `tenants/${tenantId}/sales/${sale.id}`;
  try {
    const patch: Record<string, unknown> = {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    };
    if (notes !== undefined) patch.notes = clampStr(notes, FIELD_LIMITS.NOTES_MAX);
    await updateDoc(doc(db, 'tenants', tenantId, 'sales', sale.id), patch);
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_SALE_STATUS',
      entityType: 'sale',
      entityId: sale.id,
      summary: `Updated sale ${sale.receiptNumber} status`,
      previousValue: sale.status,
      newValue: nextStatus,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSaleDetails(
  tenantId: string,
  sale: Sale,
  updates: {
    saleDate: string;
    discount: number;
    notes: string;
    fulfilmentType?: 'collection' | 'delivery';
    deliveryInfo?: string;
    itemsDescription?: string;
    reviewFlags?: string[];
  },
  saleFinancial?: SaleFinancial | null,
  isOwnerOrAdmin = false
): Promise<{ totalAmount: number; balanceDue: number; paymentStatus: 'paid' | 'partial' | 'unpaid' }> {
  const path = `tenants/${tenantId}/sales/${sale.id}`;
  const cleanDate = clampStr(updates.saleDate || sale.saleDate, 32);
  const cleanDiscount = Math.min(sale.subtotal, clampNonNeg(updates.discount));
  const newTotal = clampNonNeg(sale.subtotal - cleanDiscount);
  const newBalance = clampNonNeg(newTotal - sale.amountPaid);
  const newPaymentStatus: 'paid' | 'partial' | 'unpaid' =
    newBalance <= 0 ? 'paid' : sale.amountPaid > 0 ? 'partial' : 'unpaid';
  const cleanNotes = clampStr(updates.notes, FIELD_LIMITS.NOTES_MAX);

  try {
    const batch = writeBatch(db);
    const salePatch: Record<string, unknown> = {
      saleDate: cleanDate,
      discount: cleanDiscount,
      totalAmount: newTotal,
      balanceDue: newBalance,
      paymentStatus: newPaymentStatus,
      notes: cleanNotes,
      updatedAt: serverTimestamp(),
    };
    if (updates.fulfilmentType) salePatch.fulfilmentType = updates.fulfilmentType;
    if (updates.deliveryInfo !== undefined) {
      salePatch.deliveryInfo = clampStr(updates.deliveryInfo, FIELD_LIMITS.ADDRESS_MAX);
    }
    if (updates.itemsDescription !== undefined) {
      salePatch.itemsDescription = clampStr(updates.itemsDescription, 600);
    }
    if (updates.reviewFlags !== undefined) {
      salePatch.reviewFlags = updates.reviewFlags.slice(0, 10).map((f) => clampStr(f, 80));
    }

    batch.update(doc(db, 'tenants', tenantId, 'sales', sale.id), salePatch);

    if (isOwnerOrAdmin && saleFinancial) {
      batch.update(doc(db, 'tenants', tenantId, 'saleFinancials', sale.id), {
        totalSales: newTotal,
        profit: newTotal - saleFinancial.totalCost,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_SALE',
      entityType: 'sale',
      entityId: sale.id,
      summary: `Edited sale ${sale.receiptNumber} (date: ${cleanDate}, total: ${newTotal})`,
      previousValue: `date=${sale.saleDate}, discount=${sale.discount}, total=${sale.totalAmount}`,
      newValue: `date=${cleanDate}, discount=${cleanDiscount}, total=${newTotal}`,
    });
    return { totalAmount: newTotal, balanceDue: newBalance, paymentStatus: newPaymentStatus };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Supports recording multiple partial/final payments against a single sale and syncing any linked debt
export async function addSalePayment(
  tenantId: string,
  sale: Sale,
  payment: { amount: number; method: PaymentMethod; reference: string },
  linkedDebt?: Debt | null,
  customer?: Customer | null
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const payAmount = Math.min(sale.balanceDue, clampNonNeg(payment.amount));
  if (payAmount <= 0) throw new Error('Payment amount must be greater than 0.');

  const recordedBy = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const newPaid = clampNonNeg(sale.amountPaid + payAmount);
  const newBalance = clampNonNeg(sale.totalAmount - newPaid);
  const newPaymentStatus: 'paid' | 'partial' | 'unpaid' =
    newBalance <= 0 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';

  const existingPayments = Array.isArray(sale.payments) ? sale.payments : [];
  const cleanRef = clampStr(payment.reference || sale.receiptNumber, 80);
  // Prevent duplicate payment entries (same reference + amount + method within the same day)
  const todayStr = todayIsoDate();
  const isDuplicatePay = existingPayments.some(
    (p) =>
      Math.abs(p.amount - payAmount) < 0.01 &&
      p.method === payment.method &&
      p.reference.trim().toLowerCase() === cleanRef.trim().toLowerCase() &&
      p.paidAt.slice(0, 10) === todayStr
  );
  if (isDuplicatePay) {
    throw new Error('Duplicate payment detected: an identical payment with this reference was already recorded today.');
  }
  const nextPayments: SalePaymentRecord[] = [
    ...existingPayments.slice(0, FIELD_LIMITS.MAX_PAYMENTS - 1),
    {
      amount: payAmount,
      method: payment.method,
      reference: cleanRef,
      paidAt: new Date().toISOString(),
      recordedBy,
    },
  ];

  const path = `tenants/${tenantId}/sales/${sale.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'sales', sale.id), {
      amountPaid: newPaid,
      balanceDue: newBalance,
      paymentStatus: newPaymentStatus,
      payments: nextPayments,
      updatedAt: serverTimestamp(),
    });

    if (linkedDebt && linkedDebt.status !== 'settled') {
      const debtPay = Math.min(linkedDebt.balance, payAmount);
      if (debtPay > 0) {
        const dPaid = clampNonNeg(linkedDebt.amountPaid + debtPay);
        const dBal = clampNonNeg(linkedDebt.originalAmount - dPaid);
        batch.update(doc(db, 'tenants', tenantId, 'debts', linkedDebt.id), {
          amountPaid: dPaid,
          balance: dBal,
          status: dBal <= 0 ? 'settled' : 'partial',
          updatedAt: serverTimestamp(),
        });
        const dPayId = generateSafeId('dpay');
        const debtMethod: ExpensePaymentMethod =
          payment.method === 'credit'
            ? 'cash'
            : payment.method === 'insurance'
            ? 'other'
            : payment.method;
        batch.set(doc(db, 'tenants', tenantId, 'debtPayments', dPayId), {
          tenantId,
          debtId: linkedDebt.id,
          customerId: linkedDebt.customerId || '',
          customerName: clampStr(linkedDebt.customerName || sale.customerName || 'Walk-in Customer', FIELD_LIMITS.NAME_MAX),
          amount: debtPay,
          paymentMethod: debtMethod,
          reference: clampStr(payment.reference || sale.receiptNumber, FIELD_LIMITS.NAME_MAX),
          paidDate: todayIsoDate(),
          source: 'sale_payment',
          recordedByUid: user.uid,
          recordedByName: recordedBy,
          createdAt: serverTimestamp(),
        });
        if (customer) {
          batch.update(doc(db, 'tenants', tenantId, 'customers', customer.id), {
            totalDebt: Math.max(0, clampNonNeg(customer.totalDebt - debtPay)),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'ADD_SALE_PAYMENT',
      entityType: 'sale',
      entityId: sale.id,
      summary: `Recorded payment of ${payAmount} on ${sale.receiptNumber} (${payment.method})`,
      previousValue: `Paid: ${sale.amountPaid}, Bal: ${sale.balanceDue}`,
      newValue: `Paid: ${newPaid}, Bal: ${newBalance}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function cancelSale(tenantId: string, saleId: string, reason: string): Promise<void> {
  const path = `tenants/${tenantId}/sales/${saleId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'sales', saleId), {
      status: 'cancelled',
      notes: clampStr(`Cancelled: ${reason}`, FIELD_LIMITS.NOTES_MAX),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'CANCEL_SALE',
      entityType: 'sale',
      entityId: saleId,
      summary: `Cancelled sale ${saleId}: ${reason}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// OPERATING EXPENSES (EDITABLE DATE, RECEIPT, VOID WITH AUDIT)
// =========================================================

export async function listExpenses(tenantId: string, maxRows = 1000): Promise<Expense[]> {
  const path = `tenants/${tenantId}/expenses`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'expenses'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<Expense>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createExpense(
  tenantId: string,
  input: {
    id?: string;
    title?: string;
    category: string;
    description: string;
    amount: number;
    paymentMethod: ExpensePaymentMethod;
    expenseDate: string;
    receiptUrl?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const expenseId = input.id ? sanitizeId(input.id, 'exp') : generateSafeId('exp');
  const path = `tenants/${tenantId}/expenses/${expenseId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'expenses', expenseId), {
      tenantId,
      title: clampStr(input.title || input.description.slice(0, 60), 160),
      category: clampStr(input.category, FIELD_LIMITS.CATEGORY_MAX),
      description: clampStr(input.description || input.title || 'Operating expense', FIELD_LIMITS.NOTES_MAX),
      amount: clampNonNeg(input.amount),
      paymentMethod: input.paymentMethod,
      expenseDate: clampStr(input.expenseDate || todayIsoDate(), 32),
      receiptUrl: clampStr(input.receiptUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
      status: 'active',
      recordedByUid: user.uid,
      recordedByName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'CREATE_EXPENSE',
      entityType: 'expense',
      entityId: expenseId,
      summary: `Recorded expense "${input.title || input.description}" (${input.category}: ${input.amount}) on ${input.expenseDate}`,
    });
    return expenseId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateExpense(
  tenantId: string,
  expense: Expense,
  updates: {
    title: string;
    category: string;
    description: string;
    amount: number;
    paymentMethod: ExpensePaymentMethod;
    expenseDate: string;
    receiptUrl?: string;
  }
): Promise<void> {
  const path = `tenants/${tenantId}/expenses/${expense.id}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'expenses', expense.id), {
      title: clampStr(updates.title, 160),
      category: clampStr(updates.category, FIELD_LIMITS.CATEGORY_MAX),
      description: clampStr(updates.description || updates.title, FIELD_LIMITS.NOTES_MAX),
      amount: clampNonNeg(updates.amount),
      paymentMethod: updates.paymentMethod,
      expenseDate: clampStr(updates.expenseDate, 32),
      receiptUrl: clampStr(updates.receiptUrl ?? expense.receiptUrl ?? '', FIELD_LIMITS.MEDIA_DATA_MAX),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_EXPENSE',
      entityType: 'expense',
      entityId: expense.id,
      summary: `Edited expense "${updates.title}" (${updates.expenseDate})`,
      previousValue: `${expense.amount} (${expense.expenseDate})`,
      newValue: `${updates.amount} (${updates.expenseDate})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function voidExpense(tenantId: string, expense: Expense): Promise<void> {
  const path = `tenants/${tenantId}/expenses/${expense.id}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'expenses', expense.id), {
      status: 'voided',
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'VOID_EXPENSE',
      entityType: 'expense',
      entityId: expense.id,
      summary: `Voided expense "${expense.title || expense.description}" (${expense.amount})`,
      previousValue: 'active',
      newValue: 'voided',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteExpense(
  tenantId: string,
  expenseId: string,
  expenseSummary?: { title?: string; category?: string; amount?: number }
): Promise<void> {
  const path = `tenants/${tenantId}/expenses/${expenseId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'expenses', expenseId));
    await logAuditEvent({
      tenantId,
      action: 'DELETE_EXPENSE',
      entityType: 'expense',
      entityId: expenseId,
      summary: `Deleted expense "${expenseSummary?.title || expenseId}" (${expenseSummary?.category || 'General'}, ${expenseSummary?.amount ?? 0})`,
      previousValue: JSON.stringify(expenseSummary || { id: expenseId }).slice(0, 380),
      newValue: 'deleted',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// DEBTS & REPAYMENTS
// =========================================================

export async function listDebts(tenantId: string, maxRows = 1000): Promise<Debt[]> {
  const path = `tenants/${tenantId}/debts`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'debts'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<Debt>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listDebtPayments(tenantId: string, maxRows = 1000): Promise<DebtPayment[]> {
  const path = `tenants/${tenantId}/debtPayments`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'debtPayments'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<DebtPayment>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createManualDebt(
  tenantId: string,
  input: {
    id?: string;
    customerId: string;
    customerName: string;
    customerPhone: string;
    originalAmount: number;
    amountPaid?: number;
    dueDate: string;
    notes: string;
  },
  existingCustomer?: Customer | null
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const debtId = input.id ? sanitizeId(input.id, 'debt') : generateSafeId('debt');
  const orig = clampNonNeg(input.originalAmount);
  const paid = Math.min(orig, clampNonNeg(input.amountPaid ?? 0));
  const bal = clampNonNeg(orig - paid);
  const status: 'open' | 'partial' | 'settled' = bal <= 0 ? 'settled' : paid > 0 ? 'partial' : 'open';
  const path = `tenants/${tenantId}/debts/${debtId}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tenants', tenantId, 'debts', debtId), {
      tenantId,
      customerId: input.customerId || '',
      customerName: clampStr(input.customerName, FIELD_LIMITS.NAME_MAX),
      customerPhone: clampStr(input.customerPhone, FIELD_LIMITS.PHONE_MAX),
      saleId: '',
      originalAmount: orig,
      amountPaid: paid,
      balance: bal,
      dueDate: clampStr(input.dueDate, 32),
      status,
      notes: clampStr(input.notes, FIELD_LIMITS.NOTES_MAX),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (existingCustomer && bal > 0) {
      batch.update(doc(db, 'tenants', tenantId, 'customers', existingCustomer.id), {
        totalDebt: clampNonNeg(existingCustomer.totalDebt + bal),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return debtId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordDebtRepayment(
  tenantId: string,
  debt: Debt,
  params: {
    amount: number;
    paymentMethod: ExpensePaymentMethod;
    reference: string;
    paidDate?: string;
    source?: 'debt_repayment' | 'advance_payment' | 'imported';
    sourceRecordId?: string;
  },
  customer?: Customer | null
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const payAmount = Math.min(debt.balance, clampNonNeg(params.amount));
  if (payAmount <= 0) throw new Error('Repayment amount must be greater than 0.');

  const newPaid = clampNonNeg(debt.amountPaid + payAmount);
  const newBalance = clampNonNeg(debt.originalAmount - newPaid);
  const newStatus: 'open' | 'partial' | 'settled' = newBalance <= 0 ? 'settled' : 'partial';
  const paymentId = generateSafeId('dpay');
  const path = `tenants/${tenantId}/debts/${debt.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'debts', debt.id), {
      amountPaid: newPaid,
      balance: newBalance,
      status: newStatus,
      updatedAt: serverTimestamp(),
    });
    const dPayDoc: Record<string, unknown> = {
      tenantId,
      debtId: debt.id,
      customerId: debt.customerId,
      customerName: debt.customerName,
      amount: payAmount,
      paymentMethod: params.paymentMethod,
      reference: clampStr(params.reference, FIELD_LIMITS.NAME_MAX),
      paidDate: clampStr(params.paidDate || todayIsoDate(), 32),
      source: params.source || 'debt_repayment',
      recordedByUid: user.uid,
      recordedByName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
    };
    if (params.sourceRecordId) {
      dPayDoc.sourceRecordId = clampStr(params.sourceRecordId, 128);
    }
    batch.set(doc(db, 'tenants', tenantId, 'debtPayments', paymentId), dPayDoc);
    if (customer) {
      batch.update(doc(db, 'tenants', tenantId, 'customers', customer.id), {
        totalDebt: Math.max(0, clampNonNeg(customer.totalDebt - payAmount)),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'DEBT_REPAYMENT',
      entityType: 'debt',
      entityId: debt.id,
      summary: `Repayment of ${payAmount} from ${debt.customerName} (remaining: ${newBalance})`,
      previousValue: String(debt.balance),
      newValue: String(newBalance),
    });
    return paymentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function recordStandalonePayment(
  tenantId: string,
  params: {
    customerId: string;
    customerName: string;
    amount: number;
    paymentMethod: ExpensePaymentMethod;
    reference: string;
    paidDate: string;
    source?: 'advance_payment' | 'debt_repayment' | 'imported';
    sourceRecordId?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const amount = clampNonNeg(params.amount);
  if (amount <= 0) throw new Error('Payment amount must be greater than 0.');
  const paymentId = generateSafeId('dpay');
  const path = `tenants/${tenantId}/debtPayments/${paymentId}`;
  try {
    const payload: Record<string, unknown> = {
      tenantId,
      debtId: '',
      customerId: params.customerId ? sanitizeId(params.customerId) : '',
      customerName: clampStr(params.customerName || 'Walk-in Customer', FIELD_LIMITS.NAME_MAX),
      amount,
      paymentMethod: params.paymentMethod,
      reference: clampStr(params.reference, FIELD_LIMITS.NAME_MAX),
      paidDate: clampStr(params.paidDate || todayIsoDate(), 32),
      source: params.source || 'advance_payment',
      recordedByUid: user.uid,
      recordedByName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
    };
    if (params.sourceRecordId) {
      payload.sourceRecordId = clampStr(params.sourceRecordId, 128);
    }
    await setDoc(doc(db, 'tenants', tenantId, 'debtPayments', paymentId), payload);
    await logAuditEvent({
      tenantId,
      action: 'RECORD_CUSTOMER_PAYMENT',
      entityType: 'debtPayment',
      entityId: paymentId,
      summary: `Recorded ${params.source || 'advance_payment'} of ${amount} from ${params.customerName}`,
    });
    return paymentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// =========================================================
// SUPPLIERS MODULE (Owner / Admin / Authorized Staff ONLY)
// =========================================================

export async function listSuppliers(tenantId: string, maxRows = 300): Promise<Supplier[]> {
  const path = `tenants/${tenantId}/suppliers`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'suppliers'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<Supplier>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listSupplierTransactions(tenantId: string, maxRows = 400): Promise<SupplierTransaction[]> {
  const path = `tenants/${tenantId}/supplierTransactions`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'supplierTransactions'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<SupplierTransaction>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSupplier(
  tenantId: string,
  params: {
    name: string;
    contactPerson?: string;
    phone?: string;
    email?: string;
    address?: string;
    productsSupplied?: string;
    openingBalance?: number;
    notes?: string;
    sourceRecordId?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const supplierId = generateSafeId('sup');
  const opening = clampNonNeg(params.openingBalance || 0);
  const path = `tenants/${tenantId}/suppliers/${supplierId}`;
  try {
    const docData: Record<string, unknown> = {
      tenantId,
      name: clampStr(params.name, 140),
      contactPerson: clampStr(params.contactPerson || '', FIELD_LIMITS.NAME_MAX),
      phone: clampStr(params.phone || '', FIELD_LIMITS.PHONE_MAX),
      email: clampStr(params.email || '', FIELD_LIMITS.EMAIL_MAX),
      address: clampStr(params.address || '', FIELD_LIMITS.ADDRESS_MAX),
      productsSupplied: clampStr(params.productsSupplied || '', FIELD_LIMITS.NOTES_MAX),
      totalPurchased: opening,
      totalPaid: 0,
      outstandingBalance: opening,
      notes: clampStr(params.notes || '', FIELD_LIMITS.LONG_NOTES_MAX),
      isActive: true,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.sourceRecordId) {
      docData.sourceRecordId = clampStr(params.sourceRecordId, 128);
    }
    await setDoc(doc(db, 'tenants', tenantId, 'suppliers', supplierId), docData);
    await logAuditEvent({
      tenantId,
      action: 'CREATE_SUPPLIER',
      entityType: 'supplier',
      entityId: supplierId,
      summary: `Registered supplier ${params.name} (opening balance: ${opening})`,
    });
    return supplierId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSupplier(
  tenantId: string,
  supplierId: string,
  updates: Partial<{
    name: string;
    contactPerson: string;
    phone: string;
    email: string;
    address: string;
    productsSupplied: string;
    notes: string;
    isActive: boolean;
  }>
): Promise<void> {
  const safeId = sanitizeId(supplierId);
  const path = `tenants/${tenantId}/suppliers/${safeId}`;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.name !== undefined) payload.name = clampStr(updates.name, 140);
  if (updates.contactPerson !== undefined) payload.contactPerson = clampStr(updates.contactPerson, FIELD_LIMITS.NAME_MAX);
  if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, FIELD_LIMITS.PHONE_MAX);
  if (updates.email !== undefined) payload.email = clampStr(updates.email, FIELD_LIMITS.EMAIL_MAX);
  if (updates.address !== undefined) payload.address = clampStr(updates.address, FIELD_LIMITS.ADDRESS_MAX);
  if (updates.productsSupplied !== undefined) payload.productsSupplied = clampStr(updates.productsSupplied, FIELD_LIMITS.NOTES_MAX);
  if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, FIELD_LIMITS.LONG_NOTES_MAX);
  if (updates.isActive !== undefined) payload.isActive = Boolean(updates.isActive);

  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'suppliers', safeId), payload);
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_SUPPLIER',
      entityType: 'supplier',
      entityId: safeId,
      summary: `Updated supplier profile (${updates.name || safeId})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSupplier(tenantId: string, supplier: Supplier): Promise<void> {
  if ((supplier.outstandingBalance || 0) > 0) {
    throw new Error('Cannot delete a supplier with an unpaid outstanding balance.');
  }
  const safeId = sanitizeId(supplier.id);
  const path = `tenants/${tenantId}/suppliers/${safeId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'suppliers', safeId));
    await logAuditEvent({
      tenantId,
      action: 'DELETE_SUPPLIER',
      entityType: 'supplier',
      entityId: safeId,
      summary: `Deleted supplier ${supplier.name}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function recordSupplierTransaction(
  tenantId: string,
  supplier: Supplier,
  params: {
    type: 'purchase' | 'payment';
    amount: number;
    paymentMethod: ExpensePaymentMethod;
    reference: string;
    transactionDate: string;
    itemsSummary: string;
    notes: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const amt = clampNonNeg(params.amount);
  if (amt <= 0) throw new Error('Transaction amount must be greater than 0.');

  const nextPurchased =
    params.type === 'purchase' ? clampNonNeg((supplier.totalPurchased || 0) + amt) : supplier.totalPurchased || 0;
  const nextPaid =
    params.type === 'payment' ? clampNonNeg((supplier.totalPaid || 0) + amt) : supplier.totalPaid || 0;
  const nextBalance = Math.max(0, clampNonNeg(nextPurchased - nextPaid));
  const txId = generateSafeId('suptx');
  const path = `tenants/${tenantId}/suppliers/${supplier.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'suppliers', supplier.id), {
      totalPurchased: nextPurchased,
      totalPaid: nextPaid,
      outstandingBalance: nextBalance,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', tenantId, 'supplierTransactions', txId), {
      tenantId,
      supplierId: supplier.id,
      supplierName: clampStr(supplier.name, 140),
      type: params.type,
      amount: amt,
      paymentMethod: params.paymentMethod,
      reference: clampStr(params.reference, FIELD_LIMITS.NAME_MAX),
      transactionDate: clampStr(params.transactionDate || todayIsoDate(), 32),
      itemsSummary: clampStr(params.itemsSummary, FIELD_LIMITS.NOTES_MAX),
      notes: clampStr(params.notes, FIELD_LIMITS.NOTES_MAX),
      recordedByUid: user.uid,
      recordedByName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: params.type === 'purchase' ? 'SUPPLIER_PURCHASE' : 'SUPPLIER_PAYMENT',
      entityType: 'supplier',
      entityId: supplier.id,
      summary: `${params.type === 'purchase' ? 'Purchase' : 'Payment'} of ${amt} for supplier ${supplier.name} (balance: ${nextBalance})`,
      previousValue: String(supplier.outstandingBalance || 0),
      newValue: String(nextBalance),
    });
    return txId;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// AKIBA NA UWEKEZAJI — SAVINGS & INVESTMENT MODULE
// (Strictly excluded from operating expenses and sales!)
// =========================================================

export async function listSavingsActivities(tenantId: string, maxRows = 200): Promise<SavingsActivity[]> {
  const path = `tenants/${tenantId}/savingsActivities`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'savingsActivities'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<SavingsActivity>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listSavingsTransactions(tenantId: string, maxRows = 300): Promise<SavingsTransaction[]> {
  const path = `tenants/${tenantId}/savingsTransactions`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'savingsTransactions'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<SavingsTransaction>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSavingsActivity(
  tenantId: string,
  input: {
    savingsAccountId: SavingsAccountSlotId;
    savingsAccountName?: string;
    name: string;
    description: string;
    account: SavingsAccount;
    contributionAmount: number;
    dateContributed: string;
    expectedReturnDate: string;
    amountExpected: number;
    notes: string;
    documentUrl?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const activityId = generateSafeId('sav');
  const txId = generateSafeId('savtx');
  const contribution = clampNonNeg(input.contributionAmount);
  const slotId = resolveSavingsAccountId(input.savingsAccountId);
  const slotName = clampStr(
    input.savingsAccountName ||
      DEFAULT_SAVINGS_ACCOUNTS.find((a) => a.id === slotId)?.name ||
      'Savings Account 1',
    120
  );
  const path = `tenants/${tenantId}/savingsActivities/${activityId}`;
  const recordedByName = clampStr(user.displayName || user.email || 'Admin', FIELD_LIMITS.NAME_MAX);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tenants', tenantId, 'savingsActivities', activityId), {
      tenantId,
      savingsAccountId: slotId,
      savingsAccountName: slotName,
      name: clampStr(input.name, 160),
      description: clampStr(input.description, FIELD_LIMITS.NOTES_MAX),
      account: input.account,
      contributionAmount: contribution,
      dateContributed: clampStr(input.dateContributed || todayIsoDate(), 32),
      expectedReturnDate: clampStr(input.expectedReturnDate || '', 32),
      amountExpected: clampNonNeg(input.amountExpected || contribution),
      principalReturned: 0,
      profitReceived: 0,
      outstandingBalance: contribution,
      status: 'active',
      notes: clampStr(input.notes, FIELD_LIMITS.NOTES_MAX),
      documentUrl: clampStr(input.documentUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (contribution > 0) {
      batch.set(doc(db, 'tenants', tenantId, 'savingsTransactions', txId), {
        tenantId,
        savingsAccountId: slotId,
        savingsAccountName: slotName,
        activityId,
        activityName: clampStr(input.name, 160),
        type: 'contribution',
        account: input.account,
        amount: contribution,
        principalPortion: contribution,
        profitPortion: 0,
        transactionDate: clampStr(input.dateContributed || todayIsoDate(), 32),
        notes: clampStr(input.notes || 'Initial savings/investment contribution', FIELD_LIMITS.NOTES_MAX),
        recordedByUid: user.uid,
        recordedByName,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'SAVINGS_CONTRIBUTION',
      entityType: 'savingsActivity',
      entityId: activityId,
      summary: `Recorded savings/investment "${input.name}" in ${slotName} (${contribution} via ${input.account})`,
    });
    return activityId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function addSavingsContribution(
  tenantId: string,
  activity: SavingsActivity,
  params: {
    amount: number;
    account: SavingsAccount;
    transactionDate: string;
    notes: string;
    savingsAccountName?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const amt = clampNonNeg(params.amount);
  if (amt <= 0) throw new Error('Contribution must be greater than 0.');
  const txId = generateSafeId('savtx');
  const slotId = resolveSavingsAccountId(activity.savingsAccountId);
  const slotName = clampStr(
    params.savingsAccountName ||
      activity.savingsAccountName ||
      DEFAULT_SAVINGS_ACCOUNTS.find((a) => a.id === slotId)?.name ||
      'Savings Account 1',
    120
  );
  const newContrib = clampNonNeg(activity.contributionAmount + amt);
  const newOutstanding = clampNonNeg(newContrib - activity.principalReturned);
  const path = `tenants/${tenantId}/savingsActivities/${activity.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'savingsActivities', activity.id), {
      savingsAccountId: slotId,
      savingsAccountName: slotName,
      contributionAmount: newContrib,
      outstandingBalance: newOutstanding,
      status: 'active',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', tenantId, 'savingsTransactions', txId), {
      tenantId,
      savingsAccountId: slotId,
      savingsAccountName: slotName,
      activityId: activity.id,
      activityName: activity.name,
      type: 'contribution',
      account: params.account,
      amount: amt,
      principalPortion: amt,
      profitPortion: 0,
      transactionDate: clampStr(params.transactionDate || todayIsoDate(), 32),
      notes: clampStr(params.notes || 'Additional contribution', FIELD_LIMITS.NOTES_MAX),
      recordedByUid: user.uid,
      recordedByName: clampStr(user.displayName || user.email || 'Admin', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'SAVINGS_TOP_UP',
      entityType: 'savingsActivity',
      entityId: activity.id,
      summary: `Added contribution of ${amt} to "${activity.name}" (${slotName})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Strictly separates Returned Principal from Savings Profit!
export async function recordSavingsReturnOrWithdrawal(
  tenantId: string,
  activity: SavingsActivity,
  params: {
    amount: number;
    account: SavingsAccount;
    transactionDate: string;
    notes: string;
    isProfitOnly?: boolean;
    savingsAccountName?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const amt = clampNonNeg(params.amount);
  if (amt <= 0) throw new Error('Withdrawal or return amount must be greater than 0.');

  const slotId = resolveSavingsAccountId(activity.savingsAccountId);
  const slotName = clampStr(
    params.savingsAccountName ||
      activity.savingsAccountName ||
      DEFAULT_SAVINGS_ACCOUNTS.find((a) => a.id === slotId)?.name ||
      'Savings Account 1',
    120
  );

  const remainingPrincipal = clampNonNeg(activity.contributionAmount - activity.principalReturned);
  const principalPortion = params.isProfitOnly ? 0 : Math.min(amt, remainingPrincipal);
  const profitPortion = params.isProfitOnly ? amt : clampNonNeg(amt - principalPortion);

  const newPrincipalReturned = clampNonNeg(activity.principalReturned + principalPortion);
  const newProfitReceived = clampNonNeg(activity.profitReceived + profitPortion);
  const newOutstanding = clampNonNeg(activity.contributionAmount - newPrincipalReturned);
  const nextStatus = newOutstanding <= 0 ? 'completed' : activity.status;

  const txId = generateSafeId('savtx');
  const txType = params.isProfitOnly
    ? 'profit'
    : principalPortion > 0 && profitPortion > 0
      ? 'withdrawal'
      : principalPortion > 0
        ? 'principal_return'
        : 'profit';

  const path = `tenants/${tenantId}/savingsActivities/${activity.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'savingsActivities', activity.id), {
      savingsAccountId: slotId,
      savingsAccountName: slotName,
      principalReturned: newPrincipalReturned,
      profitReceived: newProfitReceived,
      outstandingBalance: newOutstanding,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', tenantId, 'savingsTransactions', txId), {
      tenantId,
      savingsAccountId: slotId,
      savingsAccountName: slotName,
      activityId: activity.id,
      activityName: activity.name,
      type: txType,
      account: params.account,
      amount: amt,
      principalPortion,
      profitPortion,
      transactionDate: clampStr(params.transactionDate || todayIsoDate(), 32),
      notes: clampStr(params.notes || 'Savings return / withdrawal', FIELD_LIMITS.NOTES_MAX),
      recordedByUid: user.uid,
      recordedByName: clampStr(user.displayName || user.email || 'Admin', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'SAVINGS_WITHDRAWAL',
      entityType: 'savingsActivity',
      entityId: activity.id,
      summary: `Recorded withdrawal/return of ${amt} from "${activity.name}" (${slotName}; Principal: ${principalPortion}, Profit: ${profitPortion})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Legacy financeEntries preserved for backward compatibility
export async function listFinanceEntries(tenantId: string, maxRows = 150): Promise<FinanceEntry[]> {
  try {
    const q = query(collection(db, 'tenants', tenantId, 'financeEntries'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<FinanceEntry>(snap);
  } catch {
    return [];
  }
}

export async function createFinanceEntry(
  tenantId: string,
  input: {
    id?: string;
    type: 'savings' | 'investment' | 'capital' | 'withdrawal';
    title: string;
    amount: number;
    entryDate: string;
    notes: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const entryId = input.id ? sanitizeId(input.id, 'fin') : generateSafeId('fin');
  const path = `tenants/${tenantId}/financeEntries/${entryId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'financeEntries', entryId), {
      tenantId,
      type: input.type,
      title: clampStr(input.title, FIELD_LIMITS.PRODUCT_NAME_MAX),
      amount: clampNonNeg(input.amount),
      entryDate: clampStr(input.entryDate || todayIsoDate(), 32),
      notes: clampStr(input.notes, FIELD_LIMITS.NOTES_MAX),
      recordedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return entryId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteFinanceEntry(tenantId: string, entryId: string): Promise<void> {
  const path = `tenants/${tenantId}/financeEntries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'financeEntries', entryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// CUSTOMER CARE FOLLOW-UPS
// =========================================================

export async function listFollowUps(tenantId: string, maxRows = 250): Promise<FollowUpItem[]> {
  const path = `tenants/${tenantId}/followUps`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'followUps'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<FollowUpItem>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createFollowUp(
  tenantId: string,
  input: {
    customerId: string;
    customerName: string;
    customerPhone: string;
    dueDate: string;
    scheduledTime?: string;
    status?: FollowUpStatus;
    reason: string;
    recommendedAction: string;
    recommendedActionCode?: FollowUpActionCode;
    lastVisitDate?: string;
    previousPurchasesSummary?: string;
    customerNotes?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const followUpId = generateSafeId('fup');
  const today = todayIsoDate();
  const computedStatus: FollowUpStatus =
    input.status ||
    (input.dueDate < today ? 'overdue' : input.dueDate === today ? 'due_today' : 'upcoming');
  const resolvedCode: FollowUpActionCode =
    input.recommendedActionCode && isValidFollowUpActionCode(input.recommendedActionCode)
      ? input.recommendedActionCode
      : matchPredefinedActionCode(input.recommendedAction) || 'call_customer';
  const actionLabel = getFollowUpActionLabel(resolvedCode);
  const path = `tenants/${tenantId}/followUps/${followUpId}`;

  try {
    const payload: Record<string, unknown> = {
      tenantId,
      customerId: input.customerId || '',
      customerName: clampStr(input.customerName, FIELD_LIMITS.NAME_MAX),
      customerPhone: clampStr(input.customerPhone, FIELD_LIMITS.PHONE_MAX),
      dueDate: clampStr(input.dueDate || today, 32),
      status: computedStatus,
      reason: clampStr(input.reason, 300),
      recommendedAction: actionLabel,
      recommendedActionCode: resolvedCode,
      lastVisitDate: clampStr(input.lastVisitDate || '', 32),
      previousPurchasesSummary: clampStr(input.previousPurchasesSummary || '', 300),
      customerNotes: clampStr(input.customerNotes || '', 600),
      conversations: [],
      assignedToUid: user.uid,
      assignedToName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.scheduledTime) {
      payload.scheduledTime = clampStr(input.scheduledTime, 16);
    }
    await setDoc(doc(db, 'tenants', tenantId, 'followUps', followUpId), payload);
    return followUpId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function logFollowUpContact(
  tenantId: string,
  item: FollowUpItem,
  entry: {
    method: 'call' | 'whatsapp' | 'sms' | 'in_person';
    notes: string;
    outcome: string;
    nextFollowUpDate?: string;
    nextStatus: FollowUpStatus;
    recommendedActionCode?: FollowUpActionCode;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const staffName = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const newLog: FollowUpConversation = {
    date: new Date().toISOString(),
    staffName,
    method: entry.method,
    notes: clampStr(entry.notes, 300),
    outcome: clampStr(entry.outcome, 160),
    nextFollowUpDate: clampStr(entry.nextFollowUpDate || '', 32),
  };
  const nextConversations = [...(item.conversations || []).slice(-29), newLog];
  const path = `tenants/${tenantId}/followUps/${item.id}`;
  try {
    const batch = writeBatch(db);
    const updatePatch: Record<string, unknown> = {
      conversations: nextConversations,
      status: entry.nextStatus,
      dueDate: entry.nextFollowUpDate ? clampStr(entry.nextFollowUpDate, 32) : item.dueDate,
      updatedAt: serverTimestamp(),
    };
    if (entry.recommendedActionCode && isValidFollowUpActionCode(entry.recommendedActionCode)) {
      updatePatch.recommendedActionCode = entry.recommendedActionCode;
      updatePatch.recommendedAction = getFollowUpActionLabel(entry.recommendedActionCode);
    }
    if (entry.nextStatus === 'completed' || entry.nextStatus === 'no_further_action') {
      updatePatch.completedByUid = user.uid;
      updatePatch.completedByName = staffName;
      updatePatch.completedAtIso = new Date().toISOString();
    }
    batch.update(doc(db, 'tenants', tenantId, 'followUps', item.id), updatePatch);
    if (item.customerId) {
      batch.update(doc(db, 'tenants', tenantId, 'customers', item.customerId), {
        lastFollowUpDate: todayIsoDate(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateFollowUpStatus(
  tenantId: string,
  itemId: string,
  updates: {
    status?: FollowUpStatus;
    dueDate?: string;
    scheduledTime?: string;
    customerNotes?: string;
    recommendedActionCode?: FollowUpActionCode;
    preserveLegacyAction?: string;
    closedReason?: string;
    escalationNotes?: string;
    assignedToUid?: string;
    assignedToName?: string;
    conversations?: FollowUpConversation[];
  }
): Promise<void> {
  const user = auth.currentUser;
  const staffName = clampStr(user?.displayName || user?.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const path = `tenants/${tenantId}/followUps/${itemId}`;
  try {
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.status) {
      patch.status = updates.status;
      if (updates.status === 'completed' || updates.status === 'no_further_action') {
        if (user?.uid) patch.completedByUid = user.uid;
        patch.completedByName = staffName;
        patch.completedAtIso = new Date().toISOString();
      }
    }
    if (updates.dueDate) patch.dueDate = clampStr(updates.dueDate, 32);
    if (updates.scheduledTime !== undefined) patch.scheduledTime = clampStr(updates.scheduledTime, 16);
    if (updates.customerNotes !== undefined) patch.customerNotes = clampStr(updates.customerNotes, 600);
    if (updates.assignedToUid !== undefined) patch.assignedToUid = clampStr(updates.assignedToUid, 128);
    if (updates.assignedToName !== undefined) patch.assignedToName = clampStr(updates.assignedToName, FIELD_LIMITS.NAME_MAX);
    if (updates.conversations !== undefined) {
      patch.conversations = updates.conversations.slice(-40);
    }
    if (updates.recommendedActionCode && isValidFollowUpActionCode(updates.recommendedActionCode)) {
      patch.recommendedActionCode = updates.recommendedActionCode;
      patch.recommendedAction = getFollowUpActionLabel(updates.recommendedActionCode);
      if (updates.preserveLegacyAction) {
        patch.legacyRecommendedAction = clampStr(updates.preserveLegacyAction, 300);
      }
    }
    if (updates.closedReason !== undefined) patch.closedReason = clampStr(updates.closedReason, 120);
    if (updates.escalationNotes !== undefined) {
      patch.escalatedToOwnerAt = new Date().toISOString();
      patch.escalatedByName = staffName;
      patch.escalationNotes = clampStr(updates.escalationNotes, 400);
    }
    await updateDoc(doc(db, 'tenants', tenantId, 'followUps', itemId), stripUndefinedDeep(patch));
    if (updates.escalationNotes !== undefined) {
      await logAuditEvent({
        tenantId,
        action: 'ESCALATE_FOLLOW_UP_TO_OWNER',
        entityType: 'followUp',
        entityId: itemId,
        summary: `Escalated follow-up ${itemId} to Shop Owner: ${clampStr(updates.escalationNotes, 200)}`,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function normalizePhoneKeyForMatch(rawPhone: string): string {
  const tz = normalizeTanzanianPhone(rawPhone || '');
  const digits = (tz || rawPhone || '').replace(/\D+/g, '');
  if (digits.length >= 9) return digits.slice(-9);
  return digits;
}

export function findCustomerByNormalizedPhone(
  customers: Customer[],
  phone: string
): Customer | null {
  const targetKey = normalizePhoneKeyForMatch(phone);
  if (targetKey.length < 7) return null;
  // Prefer non-archived match first, fall back to archived match so we never duplicate a phone number
  const activeMatch = customers.find(
    (c) => !c.archived && normalizePhoneKeyForMatch(c.phone || '') === targetKey
  );
  if (activeMatch) return activeMatch;
  const altActiveMatch = customers.find(
    (c) => !c.archived && c.altPhone && normalizePhoneKeyForMatch(c.altPhone) === targetKey
  );
  if (altActiveMatch) return altActiveMatch;
  return (
    customers.find(
      (c) =>
        normalizePhoneKeyForMatch(c.phone || '') === targetKey ||
        (c.altPhone && normalizePhoneKeyForMatch(c.altPhone) === targetKey)
    ) || null
  );
}

export interface TransferFollowUpToCustomerInput {
  tenantId: string;
  sourceKind: 'general' | 'dosage' | 'no_purchase_72h';
  sourceFollowUp?: FollowUpItem | null;
  sourceDosage?: DosageFollowUp | null;
  sourceCustomerId?: string;
  fullName: string;
  phone: string;
  altPhone?: string;
  email?: string;
  address?: string;
  region?: string;
  district?: string;
  customerType?: CustomerType;
  assignedStaffName?: string;
  notes?: string;
  /** When true and a customer with the same phone already exists, link follow-up history to that existing customer instead of blocking. */
  linkToExistingIfDuplicate?: boolean;
}

export interface TransferFollowUpToCustomerResult {
  customerId: string;
  customerName: string;
  customerPhone: string;
  mode: 'created' | 'linked_existing';
  linkedFollowUpsCount: number;
  linkedDosageCount: number;
  duplicateBlocked?: boolean;
  existingCustomer?: Customer;
}

/**
 * Atomically transfers a Follow-Up contact into the Customers module:
 * 1. Performs a fresh Firestore duplicate check by normalized phone number.
 * 2. Either creates a new Customer record or links to the existing matched Customer (preventing duplicates).
 * 3. Preserves all follow-up conversation/care history and links both the source record and any sibling unlinked follow-ups with the same phone.
 * 4. Automatically updates the Follow-Up status to 'moved_to_customers' without deleting any historical records.
 */
export async function transferFollowUpContactToCustomer(
  input: TransferFollowUpToCustomerInput
): Promise<TransferFollowUpToCustomerResult> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to transfer this contact.');

  const cleanName = clampStr(input.fullName.trim(), FIELD_LIMITS.NAME_MAX);
  const cleanPhone = clampStr(input.phone.trim(), FIELD_LIMITS.PHONE_MAX);
  if (!cleanName) throw new Error('Customer full name is required.');
  if (!cleanPhone || cleanPhone.replace(/\D+/g, '').length < 7) {
    throw new Error('A valid phone number is required before moving to Customers.');
  }

  const staffName = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const nowIso = new Date().toISOString();
  const today = todayIsoDate();

  // 1. Fresh Firestore read for authoritative duplicate check & sibling history linking
  const [freshCustomers, freshFollowUps, freshDosages] = await Promise.all([
    listCustomers(input.tenantId, 1000),
    listFollowUps(input.tenantId, 500),
    listDosageFollowUps(input.tenantId, 500),
  ]);

  let existingMatch: Customer | null = null;
  if (input.sourceCustomerId) {
    existingMatch = freshCustomers.find((c) => c.id === input.sourceCustomerId) || null;
  }
  if (!existingMatch) {
    existingMatch = findCustomerByNormalizedPhone(freshCustomers, cleanPhone);
  }

  if (existingMatch && !input.linkToExistingIfDuplicate) {
    return {
      customerId: existingMatch.id,
      customerName: existingMatch.fullName,
      customerPhone: existingMatch.phone,
      mode: 'linked_existing',
      linkedFollowUpsCount: 0,
      linkedDosageCount: 0,
      duplicateBlocked: true,
      existingCustomer: existingMatch,
    };
  }

  const targetCustomerId = existingMatch ? existingMatch.id : generateSafeId('cust');
  const targetCustomerName = existingMatch ? existingMatch.fullName : cleanName;
  const targetCustomerPhone = existingMatch ? existingMatch.phone || cleanPhone : cleanPhone;
  const mode: 'created' | 'linked_existing' = existingMatch ? 'linked_existing' : 'created';
  const sourceRecordId = clampStr(
    input.sourceFollowUp?.id || input.sourceDosage?.id || input.sourceCustomerId || '',
    128
  );

  const path = `tenants/${input.tenantId}/customers/${targetCustomerId}`;

  try {
    const batch = writeBatch(db);
    const customerRef = doc(db, 'tenants', input.tenantId, 'customers', targetCustomerId);

    const incomingNotes = (input.notes || '').trim();
    if (!existingMatch) {
      batch.set(customerRef, {
        tenantId: input.tenantId,
        fullName: cleanName,
        phone: cleanPhone,
        altPhone: clampStr((input.altPhone || '').trim(), FIELD_LIMITS.PHONE_MAX),
        email: clampStr((input.email || '').trim(), FIELD_LIMITS.EMAIL_MAX),
        address: clampStr((input.address || '').trim(), FIELD_LIMITS.ADDRESS_MAX),
        region: clampStr((input.region || '').trim(), 80),
        district: clampStr((input.district || '').trim(), 80),
        customerType: input.customerType || 'existing',
        optOutMarketing: false,
        assignedStaffName: clampStr((input.assignedStaffName || staffName).trim(), FIELD_LIMITS.NAME_MAX),
        archived: false,
        notes: clampStr(incomingNotes, FIELD_LIMITS.LONG_NOTES_MAX),
        totalPurchases: 0,
        totalDebt: 0,
        lastFollowUpDate: today,
        sourceRecordId,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      // Safely enrich existing customer profile without overwriting financial totals or existing notes
      const mergedNotes = incomingNotes
        ? existingMatch.notes && existingMatch.notes.includes(incomingNotes)
          ? existingMatch.notes
          : [existingMatch.notes, incomingNotes].filter(Boolean).join('\n')
        : existingMatch.notes || '';

      const customerPatch: Record<string, unknown> = {
        lastFollowUpDate: today,
        updatedAt: serverTimestamp(),
      };
      if (mergedNotes !== (existingMatch.notes || '')) {
        customerPatch.notes = clampStr(mergedNotes, FIELD_LIMITS.LONG_NOTES_MAX);
      }
      if (!existingMatch.altPhone && input.altPhone?.trim()) {
        customerPatch.altPhone = clampStr(input.altPhone.trim(), FIELD_LIMITS.PHONE_MAX);
      }
      if (!existingMatch.email && input.email?.trim()) {
        customerPatch.email = clampStr(input.email.trim(), FIELD_LIMITS.EMAIL_MAX);
      }
      if (!existingMatch.address && input.address?.trim()) {
        customerPatch.address = clampStr(input.address.trim(), FIELD_LIMITS.ADDRESS_MAX);
      }
      if (!existingMatch.region && input.region?.trim()) {
        customerPatch.region = clampStr(input.region.trim(), 80);
      }
      if (!existingMatch.district && input.district?.trim()) {
        customerPatch.district = clampStr(input.district.trim(), 80);
      }
      if (!existingMatch.assignedStaffName && input.assignedStaffName?.trim()) {
        customerPatch.assignedStaffName = clampStr(input.assignedStaffName.trim(), FIELD_LIMITS.NAME_MAX);
      }
      if (existingMatch.customerType === 'potential' && input.customerType === 'existing') {
        customerPatch.customerType = 'existing';
      }
      batch.update(customerRef, customerPatch);
    }

    let linkedFollowUpsCount = 0;
    let linkedDosageCount = 0;
    const phoneKey = normalizePhoneKeyForMatch(cleanPhone);

    // 2. Update the source general FollowUpItem (preserve full conversation history + update status)
    const updatedFollowUpIds = new Set<string>();
    if (input.sourceKind === 'general' && input.sourceFollowUp) {
      const freshSource =
        freshFollowUps.find((f) => f.id === input.sourceFollowUp!.id) || input.sourceFollowUp;
      const transferLog: FollowUpConversation = {
        date: nowIso,
        staffName,
        method: 'in_person',
        notes:
          mode === 'created'
            ? `Moved contact details (${cleanName}, ${cleanPhone}) into Customers module and linked follow-up history.`
            : `Linked follow-up history to existing Customer profile (${targetCustomerName}, ${targetCustomerPhone}).`,
        outcome: mode === 'created' ? 'Moved to Customers' : 'Linked to Existing Customer',
        nextFollowUpDate: '',
      };
      const nextConversations = [...(freshSource.conversations || []).slice(-29), transferLog];
      batch.update(doc(db, 'tenants', input.tenantId, 'followUps', freshSource.id), {
        customerId: targetCustomerId,
        customerName: targetCustomerName,
        customerPhone: targetCustomerPhone,
        status: 'moved_to_customers' as FollowUpStatus,
        conversations: nextConversations,
        completedByUid: user.uid,
        completedByName: staffName,
        completedAtIso: nowIso,
        closedReason:
          mode === 'created'
            ? 'Moved to Customers module'
            : 'Linked to existing Customer profile',
        movedToCustomerAt: nowIso,
        movedToCustomerByName: staffName,
        updatedAt: serverTimestamp(),
      });
      updatedFollowUpIds.add(freshSource.id);
      linkedFollowUpsCount += 1;
    }

    // 3. Update the source DosageFollowUp if transfer initiated from Dosage tab
    const updatedDosageIds = new Set<string>();
    if (input.sourceKind === 'dosage' && input.sourceDosage) {
      batch.update(doc(db, 'tenants', input.tenantId, 'dosageFollowUps', input.sourceDosage.id), {
        customerId: targetCustomerId,
        patientName: targetCustomerName,
        phone: targetCustomerPhone,
        movedToCustomerAt: nowIso,
        movedToCustomerByName: staffName,
        updatedAt: serverTimestamp(),
      });
      updatedDosageIds.add(input.sourceDosage.id);
      linkedDosageCount += 1;
    }

    // 4. Link any sibling unlinked follow-ups & dosage plans matching the same phone (preserves complete history)
    if (phoneKey.length >= 7) {
      for (const fu of freshFollowUps) {
        if (updatedFollowUpIds.has(fu.id)) continue;
        if (linkedFollowUpsCount + linkedDosageCount >= 200) break;
        const fuKey = normalizePhoneKeyForMatch(fu.customerPhone || '');
        if (fuKey === phoneKey && (!fu.customerId || fu.customerId !== targetCustomerId)) {
          batch.update(doc(db, 'tenants', input.tenantId, 'followUps', fu.id), {
            customerId: targetCustomerId,
            movedToCustomerAt: fu.movedToCustomerAt || nowIso,
            movedToCustomerByName: fu.movedToCustomerByName || staffName,
            updatedAt: serverTimestamp(),
          });
          updatedFollowUpIds.add(fu.id);
          linkedFollowUpsCount += 1;
        }
      }
      for (const df of freshDosages) {
        if (updatedDosageIds.has(df.id)) continue;
        if (linkedFollowUpsCount + linkedDosageCount >= 250) break;
        const dfKey = normalizePhoneKeyForMatch(df.phone || '');
        if (dfKey === phoneKey && (!df.customerId || df.customerId !== targetCustomerId)) {
          batch.update(doc(db, 'tenants', input.tenantId, 'dosageFollowUps', df.id), {
            customerId: targetCustomerId,
            movedToCustomerAt: df.movedToCustomerAt || nowIso,
            movedToCustomerByName: df.movedToCustomerByName || staffName,
            updatedAt: serverTimestamp(),
          });
          updatedDosageIds.add(df.id);
          linkedDosageCount += 1;
        }
      }
    }

    await batch.commit();

    await logAuditEvent({
      tenantId: input.tenantId,
      action: 'MOVE_FOLLOW_UP_TO_CUSTOMER',
      entityType: 'customer',
      entityId: targetCustomerId,
      summary:
        mode === 'created'
          ? `Moved follow-up contact ${targetCustomerName} (${targetCustomerPhone}) to Customers module (${linkedFollowUpsCount} care follow-ups & ${linkedDosageCount} dosage plans linked)`
          : `Linked follow-up contact ${targetCustomerName} (${targetCustomerPhone}) to existing Customer profile without creating a duplicate (${linkedFollowUpsCount} care follow-ups & ${linkedDosageCount} dosage plans linked)`,
    });

    return {
      customerId: targetCustomerId,
      customerName: targetCustomerName,
      customerPhone: targetCustomerPhone,
      mode,
      linkedFollowUpsCount,
      linkedDosageCount,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// =========================================================
// SMS CAMPAIGNS & SHOP SMS CONFIG
// =========================================================

export async function listSmsCampaigns(tenantId: string, maxRows = 150): Promise<SmsCampaign[]> {
  try {
    const q = query(collection(db, 'tenants', tenantId, 'smsCampaigns'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<SmsCampaign>(snap);
  } catch {
    return [];
  }
}

export async function createSmsCampaignRecord(
  tenantId: string,
  input: Omit<SmsCampaign, 'id' | 'tenantId' | 'createdByUid' | 'createdByName' | 'createdAt'>
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const campaignId = generateSafeId('sms');
  const path = `tenants/${tenantId}/smsCampaigns/${campaignId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'smsCampaigns', campaignId), {
      tenantId,
      name: clampStr(input.name, FIELD_LIMITS.NAME_MAX),
      internalLabel: clampStr(input.internalLabel || '', 80),
      messageType: input.messageType,
      messageBody: clampStr(input.messageBody, FIELD_LIMITS.MESSAGE_MAX),
      recipientFilter: clampStr(input.recipientFilter || '', 80),
      recipientCount: Math.max(0, Math.round(input.recipientCount)),
      validRecipientCount: Math.max(0, Math.round(input.validRecipientCount)),
      smsPartsPerMsg: Math.max(0, Math.round(input.smsPartsPerMsg)),
      totalSmsParts: Math.max(0, Math.round(input.totalSmsParts)),
      estimatedCost: clampNonNeg(input.estimatedCost),
      deliveredCount: Math.max(0, Math.round(input.deliveredCount)),
      failedCount: Math.max(0, Math.round(input.failedCount)),
      status: input.status,
      scheduledFor: clampStr(input.scheduledFor || '', 60),
      errorSummary: clampStr(input.errorSummary || '', FIELD_LIMITS.NOTES_MAX),
      createdByUid: user.uid,
      createdByName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdAt: serverTimestamp(),
    });
    return campaignId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchSmsConfig(tenantId: string): Promise<SmsConfig | null> {
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId, 'smsConfig', 'default'));
    if (!snap.exists()) return null;
    return { id: snap.id, ...snap.data() } as SmsConfig;
  } catch {
    return null;
  }
}

// =========================================================
// EMPLOYEES & INVITES (15 GRANULAR PERMISSIONS)
// =========================================================

export async function listEmployees(tenantId: string): Promise<Employee[]> {
  const path = `tenants/${tenantId}/employees`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'employees'), limit(100));
    const snap = await getDocs(q);
    return mapDocs<Employee>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

function maskInviteEmail(email: string): string {
  const trimmed = (email || '').trim().toLowerCase();
  if (!trimmed || !trimmed.includes('@')) return '';
  const [local, domain] = trimmed.split('@');
  if (local.length <= 2) return `${local[0] || '*'}*@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export function isStaffInviteExpired(invite: {
  expiresAt?: Timestamp | null;
  expiresAtIso?: string;
}): boolean {
  const nowMs = Date.now();
  if (invite.expiresAt && typeof invite.expiresAt.toMillis === 'function') {
    return invite.expiresAt.toMillis() <= nowMs;
  }
  if (invite.expiresAtIso) {
    const parsed = Date.parse(invite.expiresAtIso);
    if (Number.isFinite(parsed)) {
      return parsed <= nowMs;
    }
  }
  return false;
}

export async function listStaffInvitesForOwner(uid: string, tenantId?: string): Promise<StaffInvite[]> {
  const path = 'staffInvites';
  try {
    const q = tenantId
      ? query(collection(db, 'staffInvites'), where('tenantId', '==', tenantId), limit(150))
      : query(collection(db, 'staffInvites'), where('createdBy', '==', uid), limit(150));
    const snap = await getDocs(q);
    return mapDocs<StaffInvite>(snap).sort((a, b) => {
      const aMs = a.createdAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
  } catch (err) {
    // Fallback to createdBy filter if tenantId query fails due to rules/index
    if (tenantId) {
      try {
        const fallbackQ = query(collection(db, 'staffInvites'), where('createdBy', '==', uid), limit(150));
        const snap = await getDocs(fallbackQ);
        return mapDocs<StaffInvite>(snap).filter((i) => i.tenantId === tenantId);
      } catch {
        // fall through to standard handler
      }
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createStaffInvite(
  tenant: Tenant,
  input: {
    email: string;
    fullName: string;
    role: StaffRole;
    branchName?: string;
    expiresAtDate?: string;
    permissions: StaffPermissions;
    pharmacyPermissions?: Record<string, boolean>;
    customRoleId?: string;
    customRoleName?: string;
    autoApproveSales?: boolean;
    phone?: string;
    username?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const inviteId = generateSafeId('INV').toUpperCase();
  const path = `staffInvites/${inviteId}`;
  const cleanEmail = clampStr((input.email || '').trim().toLowerCase(), FIELD_LIMITS.EMAIL_MAX);
  const cleanBranch = clampStr((input.branchName || '').trim() || 'Main Shop', FIELD_LIMITS.NAME_MAX);

  // Default expiry: +7 days if not explicitly chosen; selected date expires at 23:59:59 UTC of that date
  let expiryDateObj: Date;
  if (input.expiresAtDate && /^\d{4}-\d{2}-\d{2}$/.test(input.expiresAtDate.trim())) {
    expiryDateObj = new Date(`${input.expiresAtDate.trim()}T23:59:59.000Z`);
  } else {
    expiryDateObj = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  }
  if (Number.isNaN(expiryDateObj.getTime()) || expiryDateObj.getTime() <= Date.now()) {
    throw new Error('Expiration date must be in the future.');
  }
  const expiresAtTs = Timestamp.fromDate(expiryDateObj);
  const expiresAtIso = expiryDateObj.toISOString();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'staffInvites', inviteId), {
      tenantId: tenant.id,
      tenantName: clampStr(tenant.name, FIELD_LIMITS.NAME_MAX),
      branchName: cleanBranch,
      email: cleanEmail,
      fullName: clampStr(input.fullName || 'Invited Staff', FIELD_LIMITS.NAME_MAX),
      role: input.role,
      canViewDashboard: Boolean(input.permissions.canViewDashboard ?? true),
      canManageSales: Boolean(input.permissions.canManageSales),
      canManageOrders: Boolean(input.permissions.canManageOrders ?? input.permissions.canManageSales),
      canManageMarketplace: Boolean(input.permissions.canManageMarketplace),
      canManageInventory: Boolean(input.permissions.canManageInventory),
      canManageExpenses: Boolean(input.permissions.canManageExpenses),
      canManageCustomers: Boolean(input.permissions.canManageCustomers),
      canManageSms: Boolean(input.permissions.canManageSms),
      canManageFollowUps: Boolean(input.permissions.canManageFollowUps),
      canManageDebts: Boolean(input.permissions.canManageDebts),
      canManageSuppliers: Boolean(input.permissions.canManageSuppliers),
      canManageSavings: Boolean(input.permissions.canManageSavings),
      canViewReports: Boolean(input.permissions.canViewReports),
      canManageTeam: Boolean(input.permissions.canManageTeam),
      canViewAuditTrail: Boolean(input.permissions.canViewAuditTrail),
      canManageSettings: Boolean(input.permissions.canManageSettings),
      canManagePatients: Boolean(input.permissions.canManagePatients),
      canManageTriage: Boolean(input.permissions.canManageTriage),
      canManageConsultations: Boolean(input.permissions.canManageConsultations),
      canManageLab: Boolean(input.permissions.canManageLab),
      canManageDental: Boolean(input.permissions.canManageDental),
      canManageRadiology: Boolean(input.permissions.canManageRadiology),
      canManagePrescriptions: Boolean(input.permissions.canManagePrescriptions),
      canManageInpatient: Boolean(input.permissions.canManageInpatient),
      canManageInsurance: Boolean(input.permissions.canManageInsurance),
      canManageMedicalCatalogue: Boolean(input.permissions.canManageMedicalCatalogue),
      ...(input.pharmacyPermissions ? { pharmacyPermissions: input.pharmacyPermissions } : {}),
      ...(input.customRoleId?.trim() ? { customRoleId: clampStr(input.customRoleId.trim(), FIELD_LIMITS.ID_MAX) } : {}),
      ...(input.customRoleName?.trim() ? { customRoleName: clampStr(input.customRoleName.trim(), FIELD_LIMITS.NAME_MAX) } : {}),
      ...(typeof input.autoApproveSales === 'boolean' ? { autoApproveSales: input.autoApproveSales } : {}),
      ...(input.phone?.trim() ? { phone: clampStr(input.phone.trim(), FIELD_LIMITS.PHONE_MAX) } : {}),
      ...(input.username?.trim() ? { username: clampStr(input.username.trim(), 64) } : {}),
      status: 'pending',
      expiresAt: expiresAtTs,
      expiresAtIso,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Non-PII preview record so invited staff can verify Shop Name, Branch & Role before signing up/in
    batch.set(doc(db, 'staffInvitePreviews', inviteId), {
      code: inviteId,
      tenantId: tenant.id,
      tenantName: clampStr(tenant.name, FIELD_LIMITS.NAME_MAX),
      branchName: cleanBranch,
      role: input.role,
      status: 'pending',
      expiresAtIso,
      emailRestricted: cleanEmail.length > 0,
      maskedEmail: maskInviteEmail(cleanEmail),
      createdBy: user.uid,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await logAuditEvent({
      tenantId: tenant.id,
      action: 'CREATE_STAFF_INVITE',
      entityType: 'staffInvite',
      entityId: inviteId,
      summary: `Invited ${input.fullName || 'Staff'} (${cleanEmail || 'code-only'}) as ${input.role} @ ${cleanBranch}, expires ${expiresAtIso.slice(0, 10)}`,
    });
    return inviteId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeStaffInvite(
  inviteId: string,
  tenantId = '',
  replacedByInviteId?: string
): Promise<void> {
  const path = `staffInvites/${inviteId}`;
  try {
    const patch: Record<string, unknown> = {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    };
    if (replacedByInviteId) {
      patch.replacedByInviteId = clampStr(replacedByInviteId, FIELD_LIMITS.ID_MAX);
    }
    await updateDoc(doc(db, 'staffInvites', inviteId), patch);
    try {
      const previewSnap = await getDoc(doc(db, 'staffInvitePreviews', inviteId));
      if (previewSnap.exists()) {
        await updateDoc(doc(db, 'staffInvitePreviews', inviteId), {
          status: 'revoked',
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Legacy invitations created before staffInvitePreviews won't have a preview doc — safe to ignore
    }
    await logAuditEvent({
      tenantId,
      action: 'REVOKE_STAFF_INVITE',
      entityType: 'staffInvite',
      entityId: inviteId,
      summary: replacedByInviteId
        ? `Revoked staff invite ${inviteId} (replaced by ${replacedByInviteId})`
        : `Revoked staff invite ${inviteId}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function replaceStaffInvite(
  tenant: Tenant,
  previousInvite: StaffInvite,
  expiresAtDate?: string
): Promise<string> {
  const newCode = await createStaffInvite(tenant, {
    email: previousInvite.email,
    fullName: previousInvite.fullName,
    role: previousInvite.role,
    branchName: previousInvite.branchName || 'Main Shop',
    expiresAtDate,
    permissions: {
      canViewDashboard: previousInvite.canViewDashboard ?? true,
      canManageSales: Boolean(previousInvite.canManageSales),
      canManageOrders: Boolean(previousInvite.canManageOrders),
      canManageMarketplace: Boolean(previousInvite.canManageMarketplace),
      canManageInventory: Boolean(previousInvite.canManageInventory),
      canManageExpenses: Boolean(previousInvite.canManageExpenses),
      canManageCustomers: Boolean(previousInvite.canManageCustomers),
      canManageSms: Boolean(previousInvite.canManageSms),
      canManageFollowUps: Boolean(previousInvite.canManageFollowUps),
      canManageDebts: Boolean(previousInvite.canManageDebts),
      canManageSavings: Boolean(previousInvite.canManageSavings),
      canManageSuppliers: Boolean(previousInvite.canManageSuppliers),
      canViewReports: Boolean(previousInvite.canViewReports),
      canManageTeam: Boolean(previousInvite.canManageTeam),
      canViewAuditTrail: Boolean(previousInvite.canViewAuditTrail),
      canManageSettings: Boolean(previousInvite.canManageSettings),
      canManagePatients: Boolean(previousInvite.canManagePatients),
      canManageTriage: Boolean(previousInvite.canManageTriage),
      canManageConsultations: Boolean(previousInvite.canManageConsultations),
      canManageLab: Boolean(previousInvite.canManageLab),
      canManageDental: Boolean(previousInvite.canManageDental),
      canManageRadiology: Boolean(previousInvite.canManageRadiology),
      canManagePrescriptions: Boolean(previousInvite.canManagePrescriptions),
      canManageInpatient: Boolean(previousInvite.canManageInpatient),
      canManageInsurance: Boolean(previousInvite.canManageInsurance),
      canManageMedicalCatalogue: Boolean(previousInvite.canManageMedicalCatalogue),
    },
  });
  if (previousInvite.status === 'pending') {
    await revokeStaffInvite(previousInvite.id, tenant.id, newCode);
  }
  return newCode;
}

/**
 * Validates and previews a staff invitation code BEFORE registration or login.
 * Reads non-PII staffInvitePreviews/{code} (and falls back to staffInvites/{code} for legacy invites when signed in).
 */
export async function previewStaffInvite(rawCode: string): Promise<StaffInvitePreview> {
  const trimmed = rawCode.trim();
  if (!trimmed || trimmed.length < 4 || !/^[A-Za-z0-9_-]{4,128}$/.test(trimmed)) {
    throw new Error('Invalid invitation code format. Please double-check the code from your shop owner.');
  }
  const candidates = Array.from(new Set([trimmed.toUpperCase(), trimmed]));

  for (const candidate of candidates) {
    try {
      const previewSnap = await getDoc(doc(db, 'staffInvitePreviews', candidate));
      if (previewSnap.exists()) {
        const d = previewSnap.data() as Record<string, unknown>;
        const rawStatus = (d.status as 'pending' | 'claimed' | 'revoked') || 'pending';
        const expiresAtIso = typeof d.expiresAtIso === 'string' ? d.expiresAtIso : undefined;
        const expired = rawStatus === 'pending' && isStaffInviteExpired({ expiresAtIso });
        const effectiveStatus = expired ? 'expired' : rawStatus;
        let reason: string | undefined;
        if (effectiveStatus === 'claimed') {
          reason = 'This invitation code has already been used.';
        } else if (effectiveStatus === 'revoked') {
          reason = 'This invitation code was revoked by the shop owner.';
        } else if (effectiveStatus === 'expired') {
          reason = 'This invitation code has expired. Ask the shop owner for a replacement code.';
        }
        return {
          code: candidate,
          tenantId: String(d.tenantId || ''),
          tenantName: String(d.tenantName || 'Registered Shop'),
          branchName: typeof d.branchName === 'string' ? d.branchName : undefined,
          role: (d.role as StaffRole) || 'cashier',
          status: effectiveStatus,
          expiresAtIso,
          emailRestricted: Boolean(d.emailRestricted),
          maskedEmail: typeof d.maskedEmail === 'string' ? d.maskedEmail : undefined,
          valid: effectiveStatus === 'pending',
          reason,
        };
      }
    } catch {
      // Try next candidate / fallback
    }
  }

  // Fallback for legacy pre-existing staffInvites created before staffInvitePreviews existed
  if (auth.currentUser?.emailVerified) {
    for (const candidate of candidates) {
      try {
        const invSnap = await getDoc(doc(db, 'staffInvites', candidate));
        if (invSnap.exists()) {
          const inv = { id: invSnap.id, ...invSnap.data() } as StaffInvite;
          const expired = inv.status === 'pending' && isStaffInviteExpired(inv);
          const effectiveStatus = expired ? 'expired' : inv.status;
          return {
            code: inv.id,
            tenantId: inv.tenantId,
            tenantName: inv.tenantName,
            branchName: inv.branchName,
            role: inv.role,
            status: effectiveStatus,
            expiresAtIso: inv.expiresAtIso,
            emailRestricted: Boolean(inv.email && inv.email.trim().length > 0),
            maskedEmail: maskInviteEmail(inv.email),
            valid: effectiveStatus === 'pending',
            reason:
              effectiveStatus === 'claimed'
                ? 'This invitation code has already been used.'
                : effectiveStatus === 'revoked'
                  ? 'This invitation code was revoked by the shop owner.'
                  : effectiveStatus === 'expired'
                    ? 'This invitation code has expired.'
                    : undefined,
          };
        }
      } catch {
        // Unauthorized or not found for this candidate
      }
    }
  }

  throw new Error(
    'Invitation code not found. Please verify the exact code with your shop owner (or sign in first if using an older invitation code).'
  );
}

/**
 * Atomically claims a staff invitation using a Firestore transaction.
 * Works for BOTH newly registered accounts AND existing users (including users who already belong to another shop).
 * Prevents double-use race conditions and enforces expiration, revocation, and case-insensitive email binding.
 */
export async function claimStaffInvite(inviteId: string): Promise<{
  tenantId: string;
  tenantName: string;
  role: StaffRole;
  branchName?: string;
}> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('You must be signed in with a verified email to accept a staff invitation.');
  }
  if (!user.emailVerified) {
    throw new Error('Please verify your email address first before accepting this staff invitation.');
  }

  const trimmed = inviteId.trim();
  if (!trimmed || !/^[A-Za-z0-9_-]{4,128}$/.test(trimmed)) {
    throw new Error('Invalid invitation code format. Please check the code from your shop owner.');
  }

  // Resolve exact document ID (uppercase for newly generated codes, exact fallback for legacy codes)
  const candidates = Array.from(new Set([trimmed.toUpperCase(), trimmed]));
  let resolvedCode: string | null = null;
  for (const candidate of candidates) {
    try {
      const probe = await getDoc(doc(db, 'staffInvites', candidate));
      if (probe.exists()) {
        resolvedCode = candidate;
        break;
      }
    } catch {
      // May fail permission check if email doesn't match or already claimed/revoked — check preview next
    }
  }

  if (!resolvedCode) {
    // Check preview doc so we can give the exact reason (expired, revoked, already used, or wrong email!)
    for (const candidate of candidates) {
      try {
        const previewSnap = await getDoc(doc(db, 'staffInvitePreviews', candidate));
        if (previewSnap.exists()) {
          const p = previewSnap.data() as Record<string, unknown>;
          if (p.status === 'claimed') {
            throw new Error('This invitation code has already been used.');
          }
          if (p.status === 'revoked') {
            throw new Error('This invitation code was revoked by the shop owner.');
          }
          if (typeof p.expiresAtIso === 'string' && isStaffInviteExpired({ expiresAtIso: p.expiresAtIso })) {
            throw new Error('This invitation code has expired. Ask your shop owner for a replacement code.');
          }
          if (p.emailRestricted) {
            throw new Error(
              `This invitation code is restricted to ${String(p.maskedEmail || 'another email address')}. Please sign in with that invited email or ask the shop owner for an open code.`
            );
          }
        }
      } catch (innerErr) {
        if (
          innerErr instanceof Error &&
          (innerErr.message.includes('already been used') ||
            innerErr.message.includes('revoked') ||
            innerErr.message.includes('expired') ||
            innerErr.message.includes('restricted'))
        ) {
          throw innerErr;
        }
      }
    }
    throw new Error(
      'Invitation code not found or not authorized for your signed-in email address. Verify the code and email with your shop owner.'
    );
  }

  const invRef = doc(db, 'staffInvites', resolvedCode);
  const previewRef = doc(db, 'staffInvitePreviews', resolvedCode);
  const userRef = doc(db, 'users', user.uid);
  const nowIso = new Date().toISOString();

  try {
    const result = await runTransaction(db, async (tx) => {
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) {
        throw new Error('Invitation code not found.');
      }
      const invite = { id: invSnap.id, ...invSnap.data() } as StaffInvite;

      if (invite.status === 'claimed') {
        throw new Error('This invitation code has already been used.');
      }
      if (invite.status === 'revoked') {
        throw new Error('This invitation code was revoked by the shop owner.');
      }
      if (invite.status !== 'pending') {
        throw new Error('This invitation code is no longer valid.');
      }
      if (isStaffInviteExpired(invite)) {
        throw new Error('This invitation code has expired. Ask your shop owner for a replacement code.');
      }
      if (invite.email && invite.email.trim().length > 0) {
        if (invite.email.trim().toLowerCase() !== user.email!.trim().toLowerCase()) {
          throw new Error(
            `This invitation is assigned to ${invite.email}. Sign in with that email address or request a new code.`
          );
        }
      }

      const empRef = doc(db, 'tenants', invite.tenantId, 'employees', user.uid);
      const [empSnap, userSnap, previewSnap] = await Promise.all([
        tx.get(empRef),
        tx.get(userRef),
        tx.get(previewRef),
      ]);

      const empPayload: Record<string, unknown> = {
        tenantId: invite.tenantId,
        userId: user.uid,
        inviteId: invite.id,
        email: user.email!.toLowerCase(),
        fullName: clampStr(
          invite.fullName && invite.fullName !== 'Invited Staff'
            ? invite.fullName
            : user.displayName || invite.fullName || 'Staff Member',
          FIELD_LIMITS.NAME_MAX
        ),
        role: invite.role,
        branchName: clampStr(invite.branchName || 'Main Shop', FIELD_LIMITS.NAME_MAX),
        canManageSales: Boolean(invite.canManageSales),
        canManageInventory: Boolean(invite.canManageInventory),
        canManageExpenses: Boolean(invite.canManageExpenses),
        canManageCustomers: Boolean(invite.canManageCustomers),
        canManageDebts: Boolean(invite.canManageDebts),
        canViewReports: Boolean(invite.canViewReports),
        isActive: true,
        ...(invite.pharmacyPermissions ? { pharmacyPermissions: invite.pharmacyPermissions } : {}),
        ...(invite.customRoleId ? { customRoleId: invite.customRoleId } : {}),
        ...(invite.customRoleName ? { customRoleName: invite.customRoleName } : {}),
        ...(typeof invite.autoApproveSales === 'boolean' ? { autoApproveSales: invite.autoApproveSales } : {}),
        ...(invite.phone ? { phone: invite.phone } : {}),
        ...(invite.username ? { username: invite.username } : {}),
        status: 'active',
        createdAt: empSnap.exists() ? empSnap.data().createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const optKeys: Array<keyof StaffPermissions> = [
        'canViewDashboard',
        'canManageOrders',
        'canManageMarketplace',
        'canManageSms',
        'canManageFollowUps',
        'canManageSuppliers',
        'canManageSavings',
        'canManageTeam',
        'canViewAuditTrail',
        'canManageSettings',
        'canManagePatients',
        'canManageTriage',
        'canManageConsultations',
        'canManageLab',
        'canManageDental',
        'canManageRadiology',
        'canManagePrescriptions',
        'canManageInpatient',
        'canManageInsurance',
        'canManageMedicalCatalogue',
      ];
      for (const k of optKeys) {
        if (typeof invite[k] === 'boolean') empPayload[k] = invite[k];
      }

      // 1. Atomically create or re-activate employee record
      tx.set(empRef, empPayload);

      // 2. Atomically mark invitation as claimed (prevents double-use race conditions)
      tx.update(invRef, {
        status: 'claimed',
        claimedByUid: user.uid,
        claimedByEmail: clampStr(user.email!.toLowerCase(), FIELD_LIMITS.EMAIL_MAX),
        claimedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });

      // 3. Update non-PII preview if present
      if (previewSnap.exists()) {
        tx.update(previewRef, {
          status: 'claimed',
          updatedAt: serverTimestamp(),
        });
      }

      // 4. Create or update users/{uid} cleanly (works for both brand-new & existing multi-shop accounts)
      if (!userSnap.exists()) {
        tx.set(userRef, {
          uid: user.uid,
          email: clampStr(user.email!.toLowerCase(), FIELD_LIMITS.EMAIL_MAX),
          displayName: clampStr(user.displayName || invite.fullName || 'Staff Member', FIELD_LIMITS.NAME_MAX),
          phone: '',
          role: 'shop_staff',
          tenantId: invite.tenantId,
          authorizedTenantIds: [invite.tenantId],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingUser = userSnap.data() as Record<string, unknown>;
        const prevList = Array.isArray(existingUser.authorizedTenantIds)
          ? (existingUser.authorizedTenantIds.filter((x) => typeof x === 'string' && x.length > 0) as string[])
          : [];
        const prevTenant = typeof existingUser.tenantId === 'string' ? existingUser.tenantId : '';
        const mergedTenants = Array.from(
          new Set([invite.tenantId, ...(prevTenant ? [prevTenant] : []), ...prevList])
        ).slice(0, 20);
        tx.update(userRef, {
          role: 'shop_staff',
          tenantId: invite.tenantId,
          authorizedTenantIds: mergedTenants,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        tenantId: invite.tenantId,
        tenantName: invite.tenantName,
        role: invite.role,
        branchName: invite.branchName,
      };
    });

    await logAuditEvent({
      tenantId: result.tenantId,
      action: 'ACCEPT_STAFF_INVITE',
      entityType: 'staffInvite',
      entityId: resolvedCode,
      summary: `${user.email} accepted invitation ${resolvedCode} as ${result.role}${result.branchName ? ` (${result.branchName})` : ''}`,
    });

    return result;
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Invitation') ||
        err.message.includes('invitation') ||
        err.message.includes('assigned') ||
        err.message.includes('expired') ||
        err.message.includes('revoked') ||
        err.message.includes('already been used') ||
        err.message.includes('verify your email'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `staffInvites/${resolvedCode}`);
  }
}

export interface AuthorizedShopSummary {
  tenantId: string;
  name: string;
  tenantName: string;
  businessType: BusinessType;
  address: string;
  region: string;
  district: string;
  currency: string;
  shopStatus: 'active' | 'inactive' | 'archived';
  subscriptionStatus: SubscriptionStatus;
  subscriptionPlanId: string;
  subscriptionPlanName: string;
  subscriptionExpiresAt: Timestamp | null;
  isSubscriptionExpired: boolean;
  accessRole: 'shop_owner' | 'shop_staff';
  staffRole?: StaffRole;
  branchName?: string;
  tenant: Tenant;
}

export function isTransientFirestoreError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '').toLowerCase();
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'network-request-failed' ||
    code === 'resource-exhausted' ||
    code === 'internal' ||
    code === 'aborted' ||
    code === 'cancelled' ||
    code === 'unauthenticated' ||
    code === 'unknown'
  ) {
    return true;
  }
  return (
    msg.includes('client is offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('deadline') ||
    msg.includes('timeout') ||
    msg.includes('quota') ||
    msg.includes('failed to fetch')
  );
}

function buildShopSummaryFromTenant(
  tid: string,
  t: Tenant,
  accessRole: 'shop_owner' | 'shop_staff',
  staffRole?: StaffRole,
  branchName?: string
): AuthorizedShopSummary {
  const fullTenant: Tenant = { ...t, id: tid };
  const expMs =
    fullTenant.subscriptionExpiresAt && typeof fullTenant.subscriptionExpiresAt.toDate === 'function'
      ? fullTenant.subscriptionExpiresAt.toDate().getTime()
      : 0;
  const expired =
    fullTenant.subscriptionStatus === 'expired' ||
    fullTenant.subscriptionStatus === 'suspended' ||
    (expMs > 0 && expMs <= Date.now());
  return {
    tenantId: tid,
    name: fullTenant.name || 'My Shop',
    tenantName: fullTenant.name || 'My Shop',
    businessType: fullTenant.businessType || 'pharmacy',
    address: fullTenant.address || '',
    region: fullTenant.region || '',
    district: fullTenant.district || '',
    currency: fullTenant.currency || 'TZS',
    shopStatus:
      fullTenant.shopStatus === 'inactive' || fullTenant.shopStatus === 'archived'
        ? fullTenant.shopStatus
        : 'active',
    subscriptionStatus: fullTenant.subscriptionStatus || 'trial',
    subscriptionPlanId: fullTenant.subscriptionPlanId || 'trial_14d',
    subscriptionPlanName: fullTenant.subscriptionPlanName || '14-Day Free Trial',
    subscriptionExpiresAt: fullTenant.subscriptionExpiresAt || null,
    isSubscriptionExpired: expired,
    accessRole,
    staffRole,
    branchName,
    tenant: fullTenant,
  };
}

/**
 * Lists all shops where the signed-in user is either the owner or an active employee.
 * Supports clean multi-shop switching without ever exposing unauthorized tenants.
 * IMPORTANT: Propagates real database/network/permission failures on the primary owned-shops
 * query so callers never misinterpret a DB error as "user has no workspace".
 */
export async function listAuthorizedShopsForUser(
  uid: string,
  profile: UserProfile | null,
  extraCandidateTenantIds: string[] = []
): Promise<AuthorizedShopSummary[]> {
  const results: AuthorizedShopSummary[] = [];
  const seen = new Set<string>();

  // 1. Shops owned by this user — MUST NOT silently swallow DB errors!
  const ownedSnap = await getDocs(
    query(collection(db, 'tenants'), where('ownerId', '==', uid), limit(50))
  );
  for (const d of ownedSnap.docs) {
    const t = d.data() as Tenant;
    seen.add(d.id);
    results.push(buildShopSummaryFromTenant(d.id, t, 'shop_owner'));
  }

  // 2. Shops from profile.tenantId + profile.authorizedTenantIds + extra candidates where user is an active employee
  const candidateIds = Array.from(
    new Set([
      ...(profile?.tenantId ? [profile.tenantId] : []),
      ...(Array.isArray(profile?.authorizedTenantIds) ? profile!.authorizedTenantIds : []),
      ...extraCandidateTenantIds,
    ])
  ).filter((id) => id && !seen.has(id));

  for (const tid of candidateIds) {
    try {
      const empSnap = await getDoc(doc(db, 'tenants', tid, 'employees', uid));
      if (!empSnap.exists()) continue;
      const emp = empSnap.data() as Employee;
      if (!emp.isActive) continue;
      const tSnap = await getDoc(doc(db, 'tenants', tid));
      if (!tSnap.exists()) continue;
      const t = tSnap.data() as Tenant;
      seen.add(tid);
      results.push(buildShopSummaryFromTenant(tid, t, 'shop_staff', emp.role, emp.branchName));
    } catch (err) {
      if (isTransientFirestoreError(err)) {
        throw err;
      }
      // Genuine permission-denied / not-found for a stale or revoked tenant can be skipped cleanly
    }
  }

  return results;
}

export async function switchUserActiveTenant(
  targetTenantId: string,
  accessRole: 'shop_owner' | 'shop_staff',
  existingAuthorizedIds: string[] = []
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const merged = Array.from(new Set([targetTenantId, ...existingAuthorizedIds])).slice(0, 50);
  const existingSnap = await getDoc(doc(db, 'users', user.uid)).catch(() => null);
  const existingRole = existingSnap?.exists() ? existingSnap.data()?.role : undefined;
  const preservedRole = existingRole === 'super_admin' ? 'super_admin' : accessRole;
  await updateDoc(doc(db, 'users', user.uid), {
    role: preservedRole,
    tenantId: targetTenantId,
    authorizedTenantIds: merged,
    updatedAt: serverTimestamp(),
  });
}

export async function updateEmployeePermissions(
  tenantId: string,
  employeeId: string,
  updates: {
    fullName: string;
    role: StaffRole;
    branchName?: string;
    isActive: boolean;
  } & StaffPermissions
): Promise<void> {
  const path = `tenants/${tenantId}/employees/${employeeId}`;
  try {
    const patch: Record<string, unknown> = {
      fullName: clampStr(updates.fullName, FIELD_LIMITS.NAME_MAX),
      role: updates.role,
      canViewDashboard: Boolean(updates.canViewDashboard ?? true),
      canManageSales: Boolean(updates.canManageSales),
      canEditSales: Boolean(updates.canEditSales),
      canManageOrders: Boolean(updates.canManageOrders),
      canManageMarketplace: Boolean(updates.canManageMarketplace),
      canManageInventory: Boolean(updates.canManageInventory),
      canTransferStock: Boolean(updates.canTransferStock),
      canViewBuyingCosts: Boolean(updates.canViewBuyingCosts),
      canManageExpenses: Boolean(updates.canManageExpenses),
      canManageCustomers: Boolean(updates.canManageCustomers),
      canManageSms: Boolean(updates.canManageSms),
      canManageFollowUps: Boolean(updates.canManageFollowUps),
      canManageDebts: Boolean(updates.canManageDebts),
      canManageSuppliers: Boolean(updates.canManageSuppliers),
      canManageSavings: Boolean(updates.canManageSavings),
      canViewReports: Boolean(updates.canViewReports),
      canManageTeam: Boolean(updates.canManageTeam),
      canViewAuditTrail: Boolean(updates.canViewAuditTrail),
      canManageSettings: Boolean(updates.canManageSettings),
      canManagePatients: Boolean(updates.canManagePatients),
      canManageTriage: Boolean(updates.canManageTriage),
      canManageConsultations: Boolean(updates.canManageConsultations),
      canManageLab: Boolean(updates.canManageLab),
      canManageDental: Boolean(updates.canManageDental),
      canManageRadiology: Boolean(updates.canManageRadiology),
      canManagePrescriptions: Boolean(updates.canManagePrescriptions),
      canManageInpatient: Boolean(updates.canManageInpatient),
      canManageInsurance: Boolean(updates.canManageInsurance),
      canManageMedicalCatalogue: Boolean(updates.canManageMedicalCatalogue),
      isActive: Boolean(updates.isActive),
      updatedAt: serverTimestamp(),
    };
    if (updates.branchName !== undefined) {
      patch.branchName = clampStr(updates.branchName, FIELD_LIMITS.NAME_MAX);
    }
    await updateDoc(doc(db, 'tenants', tenantId, 'employees', employeeId), patch);
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_STAFF_PERMISSIONS',
      entityType: 'employee',
      entityId: employeeId,
      summary: `Updated permissions for ${updates.fullName} (role=${updates.role}, active=${updates.isActive})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteEmployee(tenantId: string, employeeId: string, fullName: string): Promise<void> {
  const path = `tenants/${tenantId}/employees/${employeeId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'employees', employeeId));
    await logAuditEvent({
      tenantId,
      action: 'REMOVE_STAFF',
      entityType: 'employee',
      entityId: employeeId,
      summary: `Removed staff access for ${fullName}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// COMMUNICATIONS & TEMPLATES
// =========================================================

export async function listCommunications(tenantId: string, maxRows = 150): Promise<CommunicationLog[]> {
  const path = `tenants/${tenantId}/communications`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'communications'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<CommunicationLog>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function logCommunication(
  tenantId: string,
  input: {
    customerId: string;
    customerName: string;
    customerPhone: string;
    channel: 'whatsapp' | 'sms';
    category: MessageTemplateCategory;
    message: string;
    status: CommunicationLog['status'];
    approvedByName?: string;
    deliveryError?: string;
    senderId?: string;
    providerMessageId?: string;
    providerResponse?: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const commId = generateSafeId('msg');
  const path = `tenants/${tenantId}/communications/${commId}`;
  try {
    const payload: Record<string, unknown> = {
      tenantId,
      customerId: input.customerId || '',
      customerName: clampStr(input.customerName, FIELD_LIMITS.NAME_MAX),
      customerPhone: clampStr(input.customerPhone, FIELD_LIMITS.PHONE_MAX),
      channel: input.channel,
      category: input.category,
      message: clampStr(input.message, FIELD_LIMITS.MESSAGE_MAX),
      status: input.status,
      sentByUid: user.uid,
      createdAt: serverTimestamp(),
    };
    if (input.approvedByName) payload.approvedByName = clampStr(input.approvedByName, FIELD_LIMITS.NAME_MAX);
    if (input.deliveryError) payload.deliveryError = clampStr(input.deliveryError, 300);
    if (input.senderId) payload.senderId = clampStr(input.senderId, 40);
    if (input.providerMessageId) payload.providerMessageId = clampStr(input.providerMessageId, 120);
    if (input.providerResponse) payload.providerResponse = clampStr(input.providerResponse, 500);
    await setDoc(doc(db, 'tenants', tenantId, 'communications', commId), payload);
    return commId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listMessageTemplates(tenantId: string): Promise<MessageTemplate[]> {
  const path = `tenants/${tenantId}/messageTemplates`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'messageTemplates'), limit(100));
    const snap = await getDocs(q);
    return mapDocs<MessageTemplate>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createMessageTemplate(
  tenantId: string,
  input: {
    name: string;
    category: MessageTemplateCategory;
    body: string;
    bodySw?: string;
    bodyEn?: string;
    isActive?: boolean;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const tplId = generateSafeId('tpl');
  const path = `tenants/${tenantId}/messageTemplates/${tplId}`;
  try {
    const payload: Record<string, unknown> = {
      tenantId,
      name: clampStr(input.name, 100),
      category: input.category,
      body: clampStr(input.body, FIELD_LIMITS.MESSAGE_MAX),
      isActive: input.isActive !== false,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.bodySw) payload.bodySw = clampStr(input.bodySw, FIELD_LIMITS.MESSAGE_MAX);
    if (input.bodyEn) payload.bodyEn = clampStr(input.bodyEn, FIELD_LIMITS.MESSAGE_MAX);
    await setDoc(doc(db, 'tenants', tenantId, 'messageTemplates', tplId), payload);
    return tplId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMessageTemplate(
  tenantId: string,
  tplId: string,
  updates: {
    name?: string;
    category?: MessageTemplateCategory;
    body?: string;
    bodySw?: string;
    bodyEn?: string;
    isActive?: boolean;
  }
): Promise<void> {
  const path = `tenants/${tenantId}/messageTemplates/${tplId}`;
  try {
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) patch.name = clampStr(updates.name, 100);
    if (updates.category !== undefined) patch.category = updates.category;
    if (updates.body !== undefined) patch.body = clampStr(updates.body, FIELD_LIMITS.MESSAGE_MAX);
    if (updates.bodySw !== undefined) patch.bodySw = clampStr(updates.bodySw, FIELD_LIMITS.MESSAGE_MAX);
    if (updates.bodyEn !== undefined) patch.bodyEn = clampStr(updates.bodyEn, FIELD_LIMITS.MESSAGE_MAX);
    if (updates.isActive !== undefined) patch.isActive = updates.isActive;
    await updateDoc(doc(db, 'tenants', tenantId, 'messageTemplates', tplId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function seedDefault18Templates(tenantId: string, lang: SiteLanguage = 'sw'): Promise<number> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const existing = await listMessageTemplates(tenantId);
  const existingCats = new Set(existing.map((t) => `${t.category}::${t.name.toLowerCase()}`));
  const batch = writeBatch(db);
  let created = 0;
  for (const def of DEFAULT_18_MESSAGE_TEMPLATES) {
    const title = lang === 'sw' ? def.nameSw : def.nameEn;
    if (existingCats.has(`${def.category}::${title.toLowerCase()}`) || existing.some((e) => e.category === def.category)) {
      continue;
    }
    const id = sanitizeId(def.key, 'tpl');
    batch.set(doc(db, 'tenants', tenantId, 'messageTemplates', id), {
      tenantId,
      name: clampStr(title, 100),
      category: def.category,
      body: clampStr(lang === 'sw' ? def.bodySw : def.bodyEn, FIELD_LIMITS.MESSAGE_MAX),
      bodySw: clampStr(def.bodySw, FIELD_LIMITS.MESSAGE_MAX),
      bodyEn: clampStr(def.bodyEn, FIELD_LIMITS.MESSAGE_MAX),
      isActive: true,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    created += 1;
  }
  if (created > 0) {
    await batch.commit();
  }
  return created;
}

export async function deleteMessageTemplate(tenantId: string, tplId: string): Promise<void> {
  const path = `tenants/${tenantId}/messageTemplates/${tplId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'messageTemplates', tplId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// STOREFRONT & CUSTOMER ORDERS (PRESCRIPTION GATE & IDEMPOTENT COMPLETION)
// =========================================================

export async function listPublicShops(maxRows = 100): Promise<Tenant[]> {
  const path = 'tenants';
  try {
    const q = query(collection(db, 'tenants'), where('isPublicStorefront', '==', true), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<Tenant>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function placeCustomerOrder(params: {
  tenant: Tenant;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  fulfilmentType?: 'collection' | 'delivery';
  items: LineItem[];
  requiresPrescription?: boolean;
  prescriptionUrl?: string;
  prescriptionNotes?: string;
  notes: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in to place an order.');
  const orderId = generateSafeId('ord');
  const orderNumber = `ORD-${Date.now().toString().slice(-6)}`;
  const sanitizedItems = params.items.map((i) =>
    sanitizeLineItemForFirestore(i, { stripCostPrice: true })
  );
  const totalAmount = clampNonNeg(sanitizedItems.reduce((acc, i) => acc + i.total, 0));
  const requiresRx = Boolean(params.requiresPrescription || sanitizedItems.some((i) => i.requiresPrescription));

  const payload = {
    tenantId: params.tenant.id,
    tenantName: clampStr(params.tenant.name, FIELD_LIMITS.NAME_MAX),
    orderNumber,
    customerUid: user.uid,
    customerName: clampStr(params.customerName || user.displayName || 'Customer', FIELD_LIMITS.NAME_MAX),
    customerPhone: clampStr(params.customerPhone, FIELD_LIMITS.PHONE_MAX),
    deliveryAddress: clampStr(params.deliveryAddress, FIELD_LIMITS.ADDRESS_MAX),
    fulfilmentType: params.fulfilmentType || 'collection',
    items: sanitizedItems,
    totalAmount,
    amountPaid: 0,
    paymentStatus: 'unpaid',
    status: requiresRx ? 'prescription_review' : 'pending',
    requiresPrescription: requiresRx,
    prescriptionUrl: clampStr(params.prescriptionUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
    prescriptionNotes: clampStr(params.prescriptionNotes || '', FIELD_LIMITS.NOTES_MAX),
    prescriptionStatus: requiresRx ? 'pending' : 'not_required',
    prescriptionReviewedBy: '',
    prescriptionReviewedAt: '',
    completedSaleId: '',
    completedReceiptNumber: '',
    notes: clampStr(params.notes, FIELD_LIMITS.NOTES_MAX),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `tenants/${params.tenant.id}/orders/${orderId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tenants', params.tenant.id, 'orders', orderId), payload);
    batch.set(doc(db, 'users', user.uid, 'orders', orderId), payload);
    await batch.commit();
    return orderId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface MultiShopOrderConfirmation {
  orderId: string;
  orderNumber: string;
  tenantId: string;
  tenantName: string;
  itemCount: number;
  totalAmount: number;
  currency: string;
}

/**
 * Validates live product availability & stock against each shop's publicProducts catalog,
 * then automatically splits a multi-shop cart into separate tenant-isolated orders.
 * Each shop receives ONLY the items belonging to that shop.
 */
export async function placeMultiShopCustomerOrders(params: {
  items: MultiShopCartItem[];
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  fulfilmentType?: 'collection' | 'delivery';
  prescriptionUrl?: string;
  prescriptionNotes?: string;
  notes: string;
}): Promise<MultiShopOrderConfirmation[]> {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in to place an order.');
  if (!params.items.length) throw new Error('Your shopping cart is empty.');

  // 1. Live availability & stock check for every product in the cart
  const liveDocs = await Promise.all(
    params.items.map(async (item) => {
      const snap = await getDoc(doc(db, 'tenants', item.tenantId, 'publicProducts', item.productId));
      return { item, snap };
    })
  );

  for (const { item, snap } of liveDocs) {
    if (!snap.exists()) {
      throw new Error(`"${item.name}" from ${item.tenantName} is no longer available. Please remove it from your cart.`);
    }
    const data = snap.data() as PublicProduct;
    const avail = data.isAvailable === true && (typeof data.availableStock !== 'number' || data.availableStock > 0);
    if (!avail) {
      throw new Error(`"${item.name}" from ${item.tenantName} is currently unavailable. Please remove it to proceed.`);
    }
    if (typeof data.availableStock === 'number' && item.qty > data.availableStock) {
      throw new Error(
        `Only ${data.availableStock} ${data.unit || item.unit} of "${item.name}" available at ${item.tenantName}. Please adjust the quantity.`
      );
    }
  }

  // 2. Group strictly by tenantId so each shop only receives its own items
  const groups = groupCartByShop(params.items);
  const confirmations: MultiShopOrderConfirmation[] = [];
  const batch = writeBatch(db);
  const baseTs = Date.now().toString().slice(-5);

  groups.forEach((group, idx) => {
    const orderId = generateSafeId('ord');
    const orderNumber = `ORD-${baseTs}-${idx + 1}`;
    const lineItems: LineItem[] = group.items.map((item) => {
      const safeQty = Math.max(1, Math.floor(item.qty));
      return {
        productId: item.productId,
        sku: clampStr(item.sku || '', FIELD_LIMITS.SKU_MAX),
        name: clampStr(item.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
        qty: safeQty,
        unitPrice: clampNonNeg(item.unitPrice),
        costPrice: 0,
        total: clampNonNeg(item.unitPrice * safeQty),
        requiresPrescription: Boolean(item.requiresPrescription),
      };
    });
    const totalAmount = clampNonNeg(lineItems.reduce((acc, li) => acc + li.total, 0));
    const requiresRx = lineItems.some((li) => li.requiresPrescription);

    const payload = {
      tenantId: group.tenantId,
      tenantName: clampStr(group.tenantName, FIELD_LIMITS.NAME_MAX),
      orderNumber,
      customerUid: user.uid,
      customerName: clampStr(params.customerName || user.displayName || 'Customer', FIELD_LIMITS.NAME_MAX),
      customerPhone: clampStr(params.customerPhone, FIELD_LIMITS.PHONE_MAX),
      deliveryAddress: clampStr(params.deliveryAddress, FIELD_LIMITS.ADDRESS_MAX),
      fulfilmentType: params.fulfilmentType || 'collection',
      items: lineItems,
      totalAmount,
      amountPaid: 0,
      paymentStatus: 'unpaid',
      status: requiresRx ? 'prescription_review' : 'pending',
      requiresPrescription: requiresRx,
      prescriptionUrl: requiresRx ? clampStr(params.prescriptionUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX) : '',
      prescriptionNotes: requiresRx ? clampStr(params.prescriptionNotes || '', FIELD_LIMITS.NOTES_MAX) : '',
      prescriptionStatus: requiresRx ? 'pending' : 'not_required',
      prescriptionReviewedBy: '',
      prescriptionReviewedAt: '',
      completedSaleId: '',
      completedReceiptNumber: '',
      notes: clampStr(params.notes, FIELD_LIMITS.NOTES_MAX),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(doc(db, 'tenants', group.tenantId, 'orders', orderId), payload);
    batch.set(doc(db, 'users', user.uid, 'orders', orderId), payload);
    confirmations.push({
      orderId,
      orderNumber,
      tenantId: group.tenantId,
      tenantName: group.tenantName,
      itemCount: lineItems.reduce((sum, li) => sum + li.qty, 0),
      totalAmount,
      currency: group.currency,
    });
  });

  try {
    await batch.commit();
    return confirmations;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/orders`);
  }
}

export async function listTenantOrders(tenantId: string, maxRows = 200): Promise<CustomerOrder[]> {
  const path = `tenants/${tenantId}/orders`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'orders'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<CustomerOrder>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listCustomerOrders(customerUid: string, maxRows = 100): Promise<CustomerOrder[]> {
  const path = `users/${customerUid}/orders`;
  try {
    const q = query(collection(db, 'users', customerUid, 'orders'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<CustomerOrder>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function reviewOrderPrescription(
  order: CustomerOrder,
  decision: 'approved' | 'rejected',
  notes?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const reviewer = clampStr(user.displayName || user.email || 'Pharmacist', FIELD_LIMITS.NAME_MAX);
  const patch: Record<string, unknown> = {
    prescriptionStatus: decision,
    prescriptionReviewedBy: reviewer,
    prescriptionReviewedAt: new Date().toISOString(),
    status: decision === 'approved' ? 'accepted' : 'cancelled',
    updatedAt: serverTimestamp(),
  };
  if (notes !== undefined) patch.notes = clampStr(notes, FIELD_LIMITS.NOTES_MAX);

  const path = `tenants/${order.tenantId}/orders/${order.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', order.tenantId, 'orders', order.id), patch);
    batch.update(doc(db, 'users', order.customerUid, 'orders', order.id), patch);
    await batch.commit();
    await logAuditEvent({
      tenantId: order.tenantId,
      action: decision === 'approved' ? 'APPROVE_PRESCRIPTION' : 'REJECT_PRESCRIPTION',
      entityType: 'order',
      entityId: order.id,
      summary: `${decision.toUpperCase()} prescription for order ${order.orderNumber}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateOrderStatus(
  order: CustomerOrder,
  updates: {
    status: OrderStatus;
    amountPaid?: number;
    paymentStatus?: 'unpaid' | 'partial' | 'paid';
    notes?: string;
  }
): Promise<void> {
  if (
    ['ready_pickup', 'ready_delivery', 'completed'].includes(updates.status) &&
    order.requiresPrescription &&
    order.prescriptionStatus !== 'approved'
  ) {
    throw new Error('Prescription-only order cannot be dispensed or completed until a pharmacist approves the prescription.');
  }

  const path = `tenants/${order.tenantId}/orders/${order.id}`;
  const patch: Record<string, unknown> = {
    status: updates.status,
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.amountPaid === 'number') patch.amountPaid = clampNonNeg(updates.amountPaid);
  if (updates.paymentStatus) patch.paymentStatus = updates.paymentStatus;
  if (typeof updates.notes === 'string') patch.notes = clampStr(updates.notes, FIELD_LIMITS.NOTES_MAX);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', order.tenantId, 'orders', order.id), patch);
    batch.update(doc(db, 'users', order.customerUid, 'orders', order.id), patch);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Strictly IDEMPOTENT Order Completion: deterministic sale ID `ord_sale_${order.id}` prevents duplicate sales/deductions!
export async function completeOrderIdempotently(
  tenant: Tenant,
  order: CustomerOrder,
  params: {
    productsMap: Record<string, Product>;
    productCostsMap?: Record<string, ProductCost>;
    isOwnerOrAdmin?: boolean;
    amountPaid: number;
    paymentMethod: PaymentMethod;
  }
): Promise<{ saleId: string; receiptNumber: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (order.status === 'completed' || order.completedSaleId) {
    throw new Error(`Order ${order.orderNumber} has already been completed (Receipt: ${order.completedReceiptNumber || order.completedSaleId}).`);
  }
  if (order.status === 'cancelled') {
    throw new Error('Cancelled orders cannot be completed.');
  }
  if (order.requiresPrescription && order.prescriptionStatus !== 'approved') {
    throw new Error('Prescription-only medicines require pharmacist prescription approval before completion.');
  }

  const saleId = sanitizeId(`ord_sale_${order.id}`, 'sale');
  const existingSaleSnap = await getDoc(doc(db, 'tenants', tenant.id, 'sales', saleId));
  if (existingSaleSnap.exists()) {
    throw new Error('A sale has already been generated for this order. Duplicate completion prevented.');
  }

  const receiptNumber = generateReceiptNumber('TFC');
  const totalAmount = clampNonNeg(order.totalAmount);
  const amountPaid = Math.min(totalAmount, clampNonNeg(params.amountPaid));
  const balanceDue = clampNonNeg(totalAmount - amountPaid);
  const paymentStatus: 'paid' | 'partial' | 'unpaid' =
    balanceDue <= 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';
  const soldByName = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);

  const sanitizedItems = order.items.map((i) =>
    sanitizeLineItemForFirestore(i, { stripCostPrice: true })
  );
  const payments: SalePaymentRecord[] = amountPaid > 0
    ? [{
        amount: amountPaid,
        method: params.paymentMethod,
        reference: order.orderNumber,
        paidAt: new Date().toISOString(),
        recordedBy: soldByName,
      }]
    : [];

  const path = `tenants/${tenant.id}/orders/${order.id}`;
  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'tenants', tenant.id, 'sales', saleId), {
      tenantId: tenant.id,
      receiptNumber,
      orderId: order.id,
      customerId: '',
      customerName: clampStr(order.customerName, FIELD_LIMITS.NAME_MAX),
      items: sanitizedItems,
      subtotal: totalAmount,
      discount: 0,
      totalAmount,
      amountPaid,
      balanceDue,
      costOfGoods: 0,
      paymentMethod: params.paymentMethod,
      payments,
      paymentStatus,
      status: 'completed',
      soldByUid: user.uid,
      soldByName,
      notes: clampStr(`Marketplace Order ${order.orderNumber}`, FIELD_LIMITS.NOTES_MAX),
      saleDate: todayIsoDate(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (params.isOwnerOrAdmin) {
      const itemCosts = order.items.map((item) => {
        const costDoc = params.productCostsMap?.[item.productId];
        const prod = params.productsMap[item.productId];
        const unitCost = clampNonNeg(costDoc?.buyingPrice ?? prod?.purchasePrice ?? 0);
        return {
          productId: item.productId,
          unitCost,
          qty: item.qty,
          totalCost: clampNonNeg(unitCost * item.qty),
        };
      });
      const totalCost = clampNonNeg(itemCosts.reduce((acc, c) => acc + c.totalCost, 0));
      batch.set(doc(db, 'tenants', tenant.id, 'saleFinancials', saleId), {
        tenantId: tenant.id,
        saleId,
        receiptNumber,
        totalCost,
        totalSales: totalAmount,
        profit: totalAmount - totalCost,
        itemCosts,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const updatedProductsForSync: Array<Product & { stockQuantity: number }> = [];
    for (const item of order.items) {
      const prod = params.productsMap[item.productId];
      if (prod) {
        const newStock = Math.max(0, prod.stockQuantity - item.qty);
        batch.update(doc(db, 'tenants', tenant.id, 'products', prod.id), {
          stockQuantity: newStock,
          updatedAt: serverTimestamp(),
        });
        updatedProductsForSync.push({ ...prod, stockQuantity: newStock });
        const movId = generateSafeId('mov');
        batch.set(doc(db, 'tenants', tenant.id, 'stockMovements', movId), {
          tenantId: tenant.id,
          productId: prod.id,
          productName: clampStr(prod.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
          type: 'sale',
          quantityChange: -item.qty,
          previousStock: prod.stockQuantity,
          newStock,
          reason: `Order ${order.orderNumber} / ${receiptNumber}`,
          performedBy: user.uid,
          performedByName: soldByName,
          createdAt: serverTimestamp(),
        });
      }
    }

    if (balanceDue > 0) {
      const debtId = generateSafeId('debt');
      batch.set(doc(db, 'tenants', tenant.id, 'debts', debtId), {
        tenantId: tenant.id,
        customerId: '',
        customerName: clampStr(order.customerName, FIELD_LIMITS.NAME_MAX),
        customerPhone: clampStr(order.customerPhone, FIELD_LIMITS.PHONE_MAX),
        saleId,
        originalAmount: balanceDue,
        amountPaid: 0,
        balance: balanceDue,
        dueDate: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
        status: 'open',
        notes: `Balance from Order ${order.orderNumber} (${receiptNumber})`,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const orderPatch = {
      status: 'completed',
      amountPaid,
      paymentStatus,
      completedSaleId: saleId,
      completedReceiptNumber: receiptNumber,
      updatedAt: serverTimestamp(),
    };
    batch.update(doc(db, 'tenants', tenant.id, 'orders', order.id), orderPatch);
    batch.update(doc(db, 'users', order.customerUid, 'orders', order.id), orderPatch);

    await batch.commit();

    if (updatedProductsForSync.length > 0) {
      await Promise.all(
        updatedProductsForSync.map((p) => syncPublicProductDoc(tenant, p).catch(() => {}))
      );
    }

    await logAuditEvent({
      tenantId: tenant.id,
      action: 'COMPLETE_ORDER',
      entityType: 'order',
      entityId: order.id,
      summary: `Completed order ${order.orderNumber} → Sale ${receiptNumber} (${totalAmount})`,
    });

    return { saleId, receiptNumber };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// SUBSCRIPTIONS, PLANS, PAYMENTS, SUPPORT, NOTIFICATIONS & ADMIN
// =========================================================

export async function listSubscriptionPlans(adminMode = false): Promise<SubscriptionPlan[]> {
  const path = 'subscriptionPlans';
  try {
    const q = adminMode
      ? query(collection(db, 'subscriptionPlans'), limit(50))
      : query(collection(db, 'subscriptionPlans'), where('isActive', '==', true), limit(50));
    const snap = await getDocs(q);
    return mapDocs<SubscriptionPlan>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSubscriptionPlan(input: {
  name: string;
  billingCycle: BillingCycle;
  price: number;
  currency: string;
  durationDays: number;
  trialDays?: number;
  maxProducts: number;
  maxEmployees: number;
  maxUsers?: number;
  features?: string[];
  description: string;
  isActive: boolean;
}): Promise<string> {
  const planId = generateSafeId('plan');
  const path = `subscriptionPlans/${planId}`;
  try {
    await setDoc(doc(db, 'subscriptionPlans', planId), {
      name: clampStr(input.name, 80),
      billingCycle: input.billingCycle,
      price: clampNonNeg(input.price),
      currency: clampStr(input.currency || 'TZS', FIELD_LIMITS.CURRENCY_MAX).toUpperCase(),
      durationDays: Math.max(1, Math.min(3650, Math.round(input.durationDays))),
      trialDays: Math.max(0, Math.min(365, Math.round(input.trialDays ?? 0))),
      maxProducts: Math.max(1, Math.min(1000000, Math.round(input.maxProducts))),
      maxEmployees: Math.max(1, Math.min(10000, Math.round(input.maxEmployees))),
      maxUsers: Math.max(1, Math.min(10000, Math.round(input.maxUsers ?? input.maxEmployees + 1))),
      features: (input.features || []).slice(0, 20),
      description: clampStr(input.description, 500),
      isActive: Boolean(input.isActive),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return planId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSubscriptionPlan(
  planId: string,
  updates: {
    name: string;
    billingCycle: BillingCycle;
    price: number;
    currency: string;
    durationDays: number;
    trialDays?: number;
    maxProducts: number;
    maxEmployees: number;
    maxUsers?: number;
    features?: string[];
    description: string;
    isActive: boolean;
  }
): Promise<void> {
  const path = `subscriptionPlans/${planId}`;
  try {
    await updateDoc(doc(db, 'subscriptionPlans', planId), {
      name: clampStr(updates.name, 80),
      billingCycle: updates.billingCycle,
      price: clampNonNeg(updates.price),
      currency: clampStr(updates.currency || 'TZS', FIELD_LIMITS.CURRENCY_MAX).toUpperCase(),
      durationDays: Math.max(1, Math.min(3650, Math.round(updates.durationDays))),
      trialDays: Math.max(0, Math.min(365, Math.round(updates.trialDays ?? 0))),
      maxProducts: Math.max(1, Math.min(1000000, Math.round(updates.maxProducts))),
      maxEmployees: Math.max(1, Math.min(10000, Math.round(updates.maxEmployees))),
      maxUsers: Math.max(1, Math.min(10000, Math.round(updates.maxUsers ?? updates.maxEmployees + 1))),
      features: (updates.features || []).slice(0, 20),
      description: clampStr(updates.description, 500),
      isActive: Boolean(updates.isActive),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId: '',
      action: 'UPDATE_SUBSCRIPTION_PLAN',
      entityType: 'subscriptionPlan',
      entityId: planId,
      summary: `Updated plan "${updates.name}" (${updates.currency} ${updates.price} / ${updates.durationDays}d)`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function seedDefaultSubscriptionPlans(): Promise<void> {
  const { OFFICIAL_SUBSCRIPTION_PACKAGES } = await import('./subscriptionPackages');
  const existing = await listSubscriptionPlans(true);
  const existingById = new Map(existing.map((p) => [p.id, p]));

  // Upsert the 4 canonical packages with deterministic IDs so re-running never creates duplicates
  for (const pkg of OFFICIAL_SUBSCRIPTION_PACKAGES) {
    const path = `subscriptionPlans/${pkg.id}`;
    try {
      const prev = existingById.get(pkg.id);
      const clampedFields = {
        name: clampStr(pkg.name, 80),
        billingCycle: pkg.billingCycle,
        price: clampNonNeg(pkg.price),
        currency: clampStr(pkg.currency, FIELD_LIMITS.CURRENCY_MAX),
        durationDays: Math.max(1, Math.min(3650, Math.round(pkg.durationDays))),
        trialDays: Math.max(0, Math.min(90, Math.round(pkg.trialDays))),
        maxProducts: Math.max(1, Math.min(500000, Math.round(pkg.maxProducts))),
        maxEmployees: Math.max(1, Math.min(500, Math.round(pkg.maxEmployees))),
        maxUsers: Math.max(1, Math.min(500, Math.round(pkg.maxUsers))),
        features: pkg.features.slice(0, 20).map((f) => clampStr(f, 160)),
        description: clampStr(pkg.description, FIELD_LIMITS.NOTES_MAX),
        isActive: true,
        updatedAt: serverTimestamp(),
      };
      if (prev) {
        await updateDoc(doc(db, 'subscriptionPlans', pkg.id), clampedFields);
      } else {
        await setDoc(doc(db, 'subscriptionPlans', pkg.id), {
          ...clampedFields,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  // Deactivate legacy seeded plans (50k/150k/300k/600k) so shop owners see the clean 4 official packages
  const legacyPrices: Record<string, number> = {
    monthly: 50000,
    quarterly: 150000,
    semi_annual: 300000,
    annual: 600000,
  };
  const canonicalIds = new Set(OFFICIAL_SUBSCRIPTION_PACKAGES.map((p) => p.id));
  for (const oldPlan of existing) {
    if (!canonicalIds.has(oldPlan.id) && oldPlan.isActive && legacyPrices[oldPlan.billingCycle] === oldPlan.price) {
      await updateDoc(doc(db, 'subscriptionPlans', oldPlan.id), {
        isActive: false,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }
}

export async function toggleSubscriptionPlan(planId: string, isActive: boolean): Promise<void> {
  const path = `subscriptionPlans/${planId}`;
  try {
    await updateDoc(doc(db, 'subscriptionPlans', planId), {
      isActive,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function submitSubscriptionPayment(params: {
  tenant: Tenant;
  plan: SubscriptionPlan;
  paymentMethod: ExpensePaymentMethod;
  transactionReference: string;
  proofUrl?: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const paymentId = generateSafeId('subpay');
  const path = `subscriptionPayments/${paymentId}`;
  try {
    await setDoc(doc(db, 'subscriptionPayments', paymentId), {
      tenantId: params.tenant.id,
      tenantName: clampStr(params.tenant.name, FIELD_LIMITS.NAME_MAX),
      planId: params.plan.id,
      planName: clampStr(params.plan.name, 80),
      amount: clampNonNeg(params.plan.price),
      currency: clampStr(params.plan.currency, FIELD_LIMITS.CURRENCY_MAX),
      paymentMethod: params.paymentMethod,
      transactionReference: clampStr(params.transactionReference, FIELD_LIMITS.NAME_MAX),
      proofUrl: clampStr(params.proofUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
      submittedByUid: user.uid,
      status: 'pending',
      adminNotes: '',
      reviewedByUid: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return paymentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listMySubscriptionPayments(uid: string): Promise<SubscriptionPayment[]> {
  const path = 'subscriptionPayments';
  try {
    const q = query(collection(db, 'subscriptionPayments'), where('submittedByUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return mapDocs<SubscriptionPayment>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listAllSubscriptionPayments(): Promise<SubscriptionPayment[]> {
  const path = 'subscriptionPayments';
  try {
    const q = query(collection(db, 'subscriptionPayments'), orderBy('createdAt', 'desc'), limit(150));
    const snap = await getDocs(q);
    return mapDocs<SubscriptionPayment>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface ReviewPaymentDateOverrides {
  customStartDate?: Date;
  customExpiryDate?: Date;
  customNextPaymentDueDate?: Date;
  customDurationDays?: number;
  customPlanId?: string;
  customPlanName?: string;
  customStatus?: SubscriptionStatus;
}

export async function reviewSubscriptionPayment(
  payment: SubscriptionPayment,
  decision: 'approved' | 'rejected',
  adminNotes: string,
  planDurationDays?: number,
  planMaxEmployees?: number,
  overrides?: ReviewPaymentDateOverrides
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const { resolvePlanDurationDays } = await import('./subscriptionPackages');
  const resolvedDurationDays =
    overrides?.customDurationDays && overrides.customDurationDays > 0
      ? Math.round(overrides.customDurationDays)
      : planDurationDays && planDurationDays > 0
        ? planDurationDays
        : resolvePlanDurationDays(payment);

  if (
    decision === 'approved' &&
    overrides?.customStartDate &&
    overrides?.customExpiryDate &&
    overrides.customExpiryDate.getTime() <= overrides.customStartDate.getTime()
  ) {
    throw new Error('Subscription expiry date and time must be strictly after the start date and time.');
  }

  const idToken = await user.getIdToken(true);
  const res = await safeFetchJson<{ success?: boolean; error?: string }>(
    '/api/admin/subscriptions/review-payment',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        paymentId: payment.id,
        decision,
        adminNotes: clampStr(adminNotes, FIELD_LIMITS.NOTES_MAX),
        durationDays: resolvedDurationDays,
        planMaxEmployees: planMaxEmployees && planMaxEmployees > 0 ? planMaxEmployees : undefined,
        customStartDateIso:
          overrides?.customStartDate && !Number.isNaN(overrides.customStartDate.getTime())
            ? overrides.customStartDate.toISOString()
            : undefined,
        customExpiryDateIso:
          overrides?.customExpiryDate && !Number.isNaN(overrides.customExpiryDate.getTime())
            ? overrides.customExpiryDate.toISOString()
            : undefined,
        customNextPaymentDueDateIso:
          overrides?.customNextPaymentDueDate && !Number.isNaN(overrides.customNextPaymentDueDate.getTime())
            ? overrides.customNextPaymentDueDate.toISOString()
            : undefined,
        customPlanId: overrides?.customPlanId ? clampStr(overrides.customPlanId, 128) : undefined,
        customPlanName: overrides?.customPlanName ? clampStr(overrides.customPlanName, 80) : undefined,
        customStatus: overrides?.customStatus || undefined,
      }),
    }
  );
  if (!res.ok) {
    throw new Error(res.error || 'Failed to review subscription payment.');
  }
}

export async function adminUpdateTenantSubscriptionDates(params: {
  tenantId: string;
  startDate: Date;
  expiryDate: Date;
  nextPaymentDueDate: Date;
  subscriptionStatus: SubscriptionStatus;
  subscriptionPlanId: string;
  subscriptionPlanName: string;
  reason: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (Number.isNaN(params.startDate.getTime())) {
    throw new Error('Please enter a valid subscription start date and time.');
  }
  if (Number.isNaN(params.expiryDate.getTime())) {
    throw new Error('Please enter a valid subscription expiry date and time.');
  }
  if (Number.isNaN(params.nextPaymentDueDate.getTime())) {
    throw new Error('Please enter a valid next payment due date and time.');
  }
  if (params.expiryDate.getTime() <= params.startDate.getTime()) {
    throw new Error('Subscription expiry date and time must be strictly after the start date and time.');
  }
  const cleanReason = clampStr(params.reason, 500);
  if (cleanReason.length < 3) {
    throw new Error('Please provide a clear reason for modifying the subscription dates (at least 3 characters).');
  }

  const idToken = await user.getIdToken(true);
  const res = await safeFetchJson<{ success?: boolean; error?: string }>(
    '/api/admin/subscriptions/update-dates',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        tenantId: params.tenantId,
        startDateIso: params.startDate.toISOString(),
        expiryDateIso: params.expiryDate.toISOString(),
        nextPaymentDueDateIso: params.nextPaymentDueDate.toISOString(),
        subscriptionStatus: params.subscriptionStatus,
        subscriptionPlanId: clampStr(params.subscriptionPlanId, 128),
        subscriptionPlanName: clampStr(params.subscriptionPlanName, 80),
        reason: cleanReason,
      }),
    }
  );
  if (!res.ok) {
    throw new Error(res.error || 'Failed to update subscription dates.');
  }
}

export async function listSubscriptionHistory(tenantId?: string): Promise<SubscriptionHistoryEntry[]> {
  const path = 'subscriptionHistory';
  try {
    const q = tenantId
      ? query(collection(db, 'subscriptionHistory'), where('tenantId', '==', tenantId), limit(100))
      : query(collection(db, 'subscriptionHistory'), orderBy('createdAt', 'desc'), limit(150));
    const snap = await getDocs(q);
    const items = mapDocs<SubscriptionHistoryEntry>(snap);
    items.sort((a, b) => {
      const aMs = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0;
      const bMs = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0;
      return bMs - aMs;
    });
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminUpdateTenantSubscription(
  tenantId: string,
  updates: {
    subscriptionStatus: SubscriptionStatus;
    subscriptionPlanId?: string;
    subscriptionPlanName?: string;
    extendDays?: number;
    reason?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const tenantSnap = await getDoc(doc(db, 'tenants', tenantId));
  if (!tenantSnap.exists()) throw new Error('Shop record not found.');
  const data = tenantSnap.data();
  const prevStart = (data.subscriptionStartAt as Timestamp | undefined) || Timestamp.now();
  const prevExp = (data.subscriptionExpiresAt as Timestamp | undefined) || Timestamp.now();
  const prevPlanId = String(data.subscriptionPlanId || '');
  const prevPlanName = String(data.subscriptionPlanName || 'Trial');
  const curExp = prevExp.toDate().getTime();

  const nextExpDate =
    typeof updates.extendDays === 'number' && updates.extendDays !== 0
      ? new Date((updates.extendDays > 0 ? Math.max(Date.now(), curExp) : Date.now()) + updates.extendDays * 86_400_000)
      : prevExp.toDate();
  const safeStartDate =
    prevStart.toDate().getTime() < nextExpDate.getTime()
      ? prevStart.toDate()
      : new Date(nextExpDate.getTime() - 86_400_000);

  const reason = clampStr(
    updates.reason ||
      (updates.extendDays
        ? `Quick ${updates.extendDays > 0 ? 'extension' : 'adjustment'} (${updates.extendDays > 0 ? '+' : ''}${updates.extendDays}d)`
        : `Status updated to ${updates.subscriptionStatus}`),
    500
  );

  await adminUpdateTenantSubscriptionDates({
    tenantId,
    startDate: safeStartDate,
    expiryDate: nextExpDate,
    nextPaymentDueDate: nextExpDate,
    subscriptionStatus: updates.subscriptionStatus,
    subscriptionPlanId: updates.subscriptionPlanId || prevPlanId,
    subscriptionPlanName: updates.subscriptionPlanName || prevPlanName,
    reason,
  });
}

export async function listAllTenantsAdmin(): Promise<Tenant[]> {
  const path = 'tenants';
  try {
    const q = query(collection(db, 'tenants'), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    return mapDocs<Tenant>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listAllUsersAdmin(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    // Query without orderBy('createdAt') so legacy user docs missing createdAt are never excluded
    const q = query(collection(db, 'users'), limit(500));
    const snap = await getDocs(q);
    const rows = mapDocs<UserProfile>(snap);
    return rows.sort((a, b) => {
      const aMs = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0;
      const bMs = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0;
      if (bMs !== aMs) return bMs - aMs;
      return (a.email || '').localeCompare(b.email || '');
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listAuditLogs(tenantId?: string): Promise<AuditLog[]> {
  const path = tenantId ? `tenants/${tenantId}/auditLogs` : 'auditLogs';
  try {
    const ref = tenantId ? collection(db, 'tenants', tenantId, 'auditLogs') : collection(db, 'auditLogs');
    const q = query(ref, orderBy('createdAt', 'desc'), limit(150));
    const snap = await getDocs(q);
    return mapDocs<AuditLog>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSupportTicket(
  tenant: Tenant,
  input: {
    subject: string;
    message: string;
    priority: 'low' | 'medium' | 'high';
    category?: 'question' | 'complaint' | 'suggestion' | 'technical_issue' | 'billing' | 'other';
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const ticketId = generateSafeId('tkt');
  const path = `supportTickets/${ticketId}`;
  try {
    await setDoc(doc(db, 'supportTickets', ticketId), {
      tenantId: tenant.id,
      tenantName: clampStr(tenant.name || 'Shop', FIELD_LIMITS.NAME_MAX),
      submittedByUid: user.uid,
      submittedByEmail: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
      ...(input.category ? { category: input.category } : {}),
      subject: clampStr(input.subject, 160),
      message: clampStr(input.message, FIELD_LIMITS.MESSAGE_MAX),
      priority: input.priority,
      status: 'open',
      adminReply: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ticketId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listSupportTickets(adminMode: boolean, uid?: string): Promise<SupportTicket[]> {
  const path = 'supportTickets';
  try {
    const q = adminMode
      ? query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'), limit(100))
      : query(collection(db, 'supportTickets'), where('submittedByUid', '==', uid || ''), limit(50));
    const snap = await getDocs(q);
    return mapDocs<SupportTicket>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function replySupportTicket(
  ticketId: string,
  status: 'open' | 'in_progress' | 'resolved',
  adminReply: string
): Promise<void> {
  const path = `supportTickets/${ticketId}`;
  try {
    await updateDoc(doc(db, 'supportTickets', ticketId), {
      status,
      adminReply: clampStr(adminReply, FIELD_LIMITS.MESSAGE_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listPlatformNotifications(
  adminMode = false,
  tenantId?: string
): Promise<PlatformNotification[]> {
  const path = 'platformNotifications';
  try {
    if (adminMode) {
      const q = query(collection(db, 'platformNotifications'), orderBy('createdAt', 'desc'), limit(50));
      const snap = await getDocs(q);
      return mapDocs<PlatformNotification>(snap);
    }
    const allQ = query(collection(db, 'platformNotifications'), where('targetTenantId', '==', 'all'), limit(20));
    const queries = [getDocs(allQ)];
    if (tenantId) {
      const tenantQ = query(
        collection(db, 'platformNotifications'),
        where('targetTenantId', '==', tenantId),
        limit(20)
      );
      queries.push(getDocs(tenantQ));
    }
    const snaps = await Promise.all(queries);
    const mergedMap = new Map<string, PlatformNotification>();
    for (const s of snaps) {
      for (const item of mapDocs<PlatformNotification>(s)) {
        mergedMap.set(item.id, item);
      }
    }
    return Array.from(mergedMap.values()).sort((a, b) => {
      const aMs = a.createdAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPlatformNotification(input: {
  title: string;
  message: string;
  targetTenantId: string;
  severity: 'info' | 'warning' | 'urgent';
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const notifId = generateSafeId('ntf');
  const path = `platformNotifications/${notifId}`;
  try {
    await setDoc(doc(db, 'platformNotifications', notifId), {
      title: clampStr(input.title, 140),
      message: clampStr(input.message, 800),
      targetTenantId: input.targetTenantId || 'all',
      severity: input.severity,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    });
    return notifId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// =========================================================
// EXCEL IMPORT BATCH TRACKING & SAFE ROLLBACK (OWNER / ADMIN)
// =========================================================

export async function listImportBatches(tenantId: string, maxRows = 50): Promise<ImportBatch[]> {
  const path = `tenants/${tenantId}/importBatches`;
  try {
    const q = query(
      collection(db, 'tenants', tenantId, 'importBatches'),
      orderBy('createdAt', 'desc'),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return mapDocs<ImportBatch>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createImportBatchRecord(
  tenantId: string,
  input: {
    batchId: string;
    templateType: ImportTemplateType;
    fileName: string;
    totalRows: number;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    failedCount: number;
    createdIds: string[];
    createdCustomerIds?: string[];
    createdDebtIds?: string[];
    updatedSnapshots?: ImportBatchSnapshot[];
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const safeId = sanitizeId(input.batchId, 'IMP');
  const path = `tenants/${tenantId}/importBatches/${safeId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'importBatches', safeId), {
      tenantId,
      templateType: input.templateType,
      fileName: clampStr(input.fileName, 160),
      totalRows: Math.max(0, Math.round(input.totalRows)),
      createdCount: Math.max(0, Math.round(input.createdCount)),
      updatedCount: Math.max(0, Math.round(input.updatedCount)),
      skippedCount: Math.max(0, Math.round(input.skippedCount)),
      failedCount: Math.max(0, Math.round(input.failedCount)),
      createdIds: input.createdIds.slice(0, 500),
      createdCustomerIds: (input.createdCustomerIds || []).slice(0, 500),
      createdDebtIds: (input.createdDebtIds || []).slice(0, 500),
      updatedSnapshots: (input.updatedSnapshots || []).slice(0, 500),
      status: 'completed',
      importedByUid: user.uid,
      importedByName: clampStr(user.displayName || user.email || 'Owner', FIELD_LIMITS.NAME_MAX),
      importedByEmail: clampStr(user.email || '', 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'EXCEL_IMPORT_BATCH',
      entityType: 'importBatch',
      entityId: safeId,
      summary: `Imported ${input.templateType} batch ${safeId} (${input.createdCount} created, ${input.updatedCount} updated, ${input.skippedCount} skipped, ${input.failedCount} failed)`,
    });
    return safeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function rollbackImportBatch(
  tenantId: string,
  batchRecord: ImportBatch,
  currentProducts: Product[],
  isOwnerOrAdmin: boolean,
  tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>
): Promise<{ revertedCount: number; errors: string[] }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (batchRecord.status === 'rolled_back') {
    return { revertedCount: 0, errors: ['Batch has already been rolled back.'] };
  }

  let revertedCount = 0;
  const errors: string[] = [];
  const productMap = new Map<string, Product>();
  for (const p of currentProducts) productMap.set(p.id, p);

  if (batchRecord.templateType === 'expenses') {
    for (const expId of batchRecord.createdIds || []) {
      try {
        await deleteDoc(doc(db, 'tenants', tenantId, 'expenses', expId));
        revertedCount++;
      } catch (e) {
        errors.push(`Expense ${expId}: ${e instanceof Error ? e.message : 'rollback failed'}`);
      }
    }
  } else if (batchRecord.templateType === 'products') {
    for (const prodId of batchRecord.createdIds || []) {
      try {
        await deleteProduct(tenantId, prodId, isOwnerOrAdmin);
        revertedCount++;
      } catch (e) {
        errors.push(`Product ${prodId}: ${e instanceof Error ? e.message : 'delete failed'}`);
      }
    }
    for (const snap of batchRecord.updatedSnapshots || []) {
      const existing = productMap.get(snap.productId);
      if (!existing) continue;
      try {
        await updateProduct(
          tenantId,
          existing.id,
          {
            sku: existing.sku,
            name: existing.name,
            brandName: existing.brandName,
            genericName: existing.genericName,
            strength: existing.strength,
            dosageForm: existing.dosageForm,
            packaging: existing.packaging,
            category: snap.prevCategory || existing.category,
            description: existing.description,
            imageUrl: existing.imageUrl,
            purchasePrice: snap.prevBuyingPrice,
            suggestedBuyingPrice: snap.prevBuyingPrice,
            sellingPrice: snap.prevSellingPrice,
            stockQuantity: snap.prevStockQuantity,
            lowStockThreshold: existing.lowStockThreshold,
            expiryDate: existing.expiryDate,
            unit: existing.unit,
            isPublic: existing.isPublic,
            requiresPrescription: existing.requiresPrescription,
            hideWhenOutOfStock: existing.hideWhenOutOfStock,
          },
          { isOwnerOrAdmin, tenantMeta }
        );
        revertedCount++;
      } catch (e) {
        errors.push(`Restore product ${existing.name}: ${e instanceof Error ? e.message : 'restore failed'}`);
      }
    }
  } else if (batchRecord.templateType === 'sales') {
    for (const saleId of batchRecord.createdIds || []) {
      try {
        await updateDoc(doc(db, 'tenants', tenantId, 'sales', saleId), {
          status: 'cancelled',
          notes: clampStr(`Rolled back import batch ${batchRecord.id}`, FIELD_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
        if (isOwnerOrAdmin) {
          try {
            await updateDoc(doc(db, 'tenants', tenantId, 'saleFinancials', saleId), {
              totalCost: 0,
              totalSales: 0,
              profit: 0,
              updatedAt: serverTimestamp(),
            });
          } catch {
            // ignore if saleFinancials absent
          }
        }
        revertedCount++;
      } catch (e) {
        errors.push(`Sale ${saleId}: ${e instanceof Error ? e.message : 'cancel failed'}`);
      }
    }
    for (const debtId of batchRecord.createdDebtIds || []) {
      try {
        await updateDoc(doc(db, 'tenants', tenantId, 'debts', debtId), {
          balance: 0,
          status: 'settled',
          notes: clampStr(`Rolled back import batch ${batchRecord.id}`, FIELD_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore if already settled or modified
      }
    }
    for (const custId of batchRecord.createdCustomerIds || []) {
      try {
        await deleteDoc(doc(db, 'tenants', tenantId, 'customers', custId));
      } catch {
        // Customer has remaining financial history; preserve for audit safety
      }
    }
  }

  const batchPath = `tenants/${tenantId}/importBatches/${batchRecord.id}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'importBatches', batchRecord.id), {
      status: 'rolled_back',
      rolledBackAt: new Date().toISOString(),
      rolledBackByUid: user.uid,
      rolledBackByName: clampStr(user.displayName || user.email || 'Owner', FIELD_LIMITS.NAME_MAX),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'ROLLBACK_IMPORT_BATCH',
      entityType: 'importBatch',
      entityId: batchRecord.id,
      summary: `Rolled back ${batchRecord.templateType} import batch ${batchRecord.id} (${revertedCount} records reverted)`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, batchPath);
  }

  return { revertedCount, errors };
}

// =========================================================
// AUTHORIZED FULL SALE EDITING WITH IMMUTABLE AUDIT TRAIL
// =========================================================

export async function updateSaleFull(
  tenantId: string,
  sale: Sale,
  updates: {
    customerId: string;
    customerName: string;
    customerPhone: string;
    customerLocation: string;
    saleDate: string;
    items: LineItem[];
    discount: number;
    vatMode: VatMode;
    vatRate: number;
    directCost: number;
    amountPaid?: number;
    /** Optional new payment collected during edit — appended cleanly without duplicating confirmed payments */
    additionalPayment?: {
      amount: number;
      method: PaymentMethod;
      reference?: string;
      date?: string;
    } | null;
    /** When true, updates.amountPaid explicitly overrides confirmed total paid (e.g. correcting a historical typo) */
    overrideConfirmedPaid?: boolean;
    paymentMethod: PaymentMethod;
    status: SaleStatus;
    fulfilmentType?: 'collection' | 'delivery';
    deliveryInfo?: string;
    notes: string;
    editReason: string;
  },
  context: {
    productsMap: Record<string, Product>;
    customersMap?: Record<string, Customer>;
    saleFinancial?: SaleFinancial | null;
    linkedDebt?: Debt | null;
    isOwnerOrAdmin: boolean;
  }
): Promise<{
  sale: Sale;
  receiptNumber: string;
  originalReceiptNumber: string;
  receiptVersion: number;
  totalAmount: number;
  balanceDue: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const reason = updates.editReason.trim();
  if (reason.length < 3) {
    throw new Error('Please provide a clear reason for editing this sale (minimum 3 characters).');
  }
  if (updates.items.length === 0 || updates.items.length > FIELD_LIMITS.MAX_LINE_ITEMS) {
    throw new Error('Sale must contain at least 1 item.');
  }

  const nowIso = new Date().toISOString();
  const editorName = clampStr(user.displayName || user.email || 'Owner', FIELD_LIMITS.NAME_MAX);
  if (!tenantId || !sale?.id) {
    throw new Error('Missing shop or sale identifier. Please refresh and try again.');
  }
  const cleanCustomerName = clampStr(updates.customerName || 'Walk-in Customer', FIELD_LIMITS.NAME_MAX);
  const cleanCustomerPhone = clampStr(updates.customerPhone || '', FIELD_LIMITS.PHONE_MAX);
  const cleanCustomerLocation = clampStr(updates.customerLocation || '', FIELD_LIMITS.ADDRESS_MAX);
  const cleanSaleDate = clampStr(updates.saleDate || sale.saleDate || todayIsoDate(), 32);
  const cleanNotes = clampStr(updates.notes, FIELD_LIMITS.NOTES_MAX);

  const sanitizedItems: LineItem[] = updates.items.map((i) =>
    sanitizeLineItemForFirestore(i, { stripCostPrice: true })
  );

  const subtotal = clampNonNeg(sanitizedItems.reduce((s, i) => s + i.total, 0));
  const discount = Math.min(subtotal, clampNonNeg(updates.discount));
  const directCost = clampNonNeg(updates.directCost);
  const vatCalc = calculateVat(subtotal - discount, updates.vatMode, updates.vatRate);
  const totalAmount = clampNonNeg(vatCalc.grandTotal);

  // Payment reconciliation: preserve confirmed payment history, prevent duplicate counting,
  // and compute Outstanding Balance = Math.max(0, Corrected Total - Confirmed Payments)
  const useOverride =
    updates.overrideConfirmedPaid === true ||
    (!updates.additionalPayment &&
      updates.amountPaid !== undefined &&
      Math.abs(clampNonNeg(updates.amountPaid) - clampNonNeg(sale.amountPaid)) > 0.001);

  const paymentRecon = reconcileSaleEditPayments({
    existingSale: sale,
    newTotalAmount: totalAmount,
    newStatus: updates.status,
    paymentMethod: updates.paymentMethod,
    additionalPayment: updates.additionalPayment || null,
    overrideAmountPaid: useOverride && updates.amountPaid !== undefined ? clampNonNeg(updates.amountPaid) : null,
    editorName,
    nowIso,
  });

  const amountPaid = paymentRecon.amountPaid;
  const balanceDue = paymentRecon.balanceDue;
  const paymentStatus = paymentRecon.paymentStatus;
  const itemsDescription = clampStr(
    sanitizedItems.map((i) => `${i.name}${i.qty > 1 ? ` x${i.qty}` : ''}`).join(', '),
    600
  );

  // Receipt Version Management: supersede prior version(s) and issue new current version
  const versionState = buildNextReceiptVersionState(sale, {
    editorUid: user.uid,
    editorName,
    editedAtIso: nowIso,
    editReason: clampStr(reason, 300),
    customerName: cleanCustomerName,
    customerPhone: cleanCustomerPhone,
    items: sanitizedItems,
    itemsDescription,
    subtotal,
    discount,
    vatEnabled: vatCalc.vatEnabled,
    vatMode: vatCalc.vatMode,
    vatRate: vatCalc.vatRate,
    vatAmount: vatCalc.vatAmount,
    totalAmount,
    amountPaid,
    balanceDue,
    paymentMethod: updates.paymentMethod,
    statusAtIssue: updates.status,
    notes: cleanNotes,
  });

  const path = `tenants/${tenantId}/sales/${sale.id}`;
  try {
    const batch = writeBatch(db);
    const salePatch: Record<string, unknown> = {
      receiptNumber: versionState.receiptNumber,
      originalReceiptNumber: versionState.originalReceiptNumber,
      receiptVersion: versionState.receiptVersion,
      receiptVersions: versionState.receiptVersions,
      customerId: updates.customerId || '',
      customerName: cleanCustomerName,
      customerPhone: cleanCustomerPhone,
      customerLocation: cleanCustomerLocation,
      saleDate: cleanSaleDate,
      items: sanitizedItems,
      itemsDescription,
      subtotal,
      discount,
      vatEnabled: vatCalc.vatEnabled,
      vatMode: vatCalc.vatMode,
      vatRate: vatCalc.vatRate,
      vatAmount: vatCalc.vatAmount,
      directCost,
      totalAmount,
      amountPaid,
      balanceDue,
      payments: paymentRecon.payments,
      paymentMethod: updates.paymentMethod,
      paymentStatus,
      status: updates.status,
      notes: cleanNotes,
      lastEditedBy: editorName,
      lastEditedByUid: user.uid,
      lastEditedAtIso: nowIso,
      lastEditedReason: clampStr(reason, 300),
      updatedAt: serverTimestamp(),
    };
    if (updates.fulfilmentType) salePatch.fulfilmentType = updates.fulfilmentType;
    if (updates.deliveryInfo !== undefined) {
      salePatch.deliveryInfo = clampStr(updates.deliveryInfo, FIELD_LIMITS.ADDRESS_MAX);
    }

    // Reconcile inventory stock deltas ONLY (never re-deduct full sale; safely skips HIST/custom items)
    const stockDeltas = computeSaleEditStockDeltas({
      oldItems: sale.items || [],
      newItems: sanitizedItems,
      oldStatus: sale.status,
      newStatus: updates.status,
      oldStockDeducted: sale.stockDeducted,
      productsMap: context.productsMap,
    });

    if (updates.status !== 'cancelled' && stockDeltas.length > 0 && sale.stockDeducted === false) {
      salePatch.stockDeducted = true;
    } else if (updates.status === 'cancelled' && sale.stockDeducted !== false) {
      salePatch.stockDeducted = false;
    }

    batch.update(doc(db, 'tenants', tenantId, 'sales', sale.id), stripUndefinedDeep(salePatch));

    for (const delta of stockDeltas) {
      batch.update(doc(db, 'tenants', tenantId, 'products', delta.productId), {
        stockQuantity: delta.newStock,
        updatedAt: serverTimestamp(),
      });
      const movId = generateSafeId('mov');
      batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
        tenantId,
        productId: delta.productId,
        productName: clampStr(delta.productName, FIELD_LIMITS.PRODUCT_NAME_MAX),
        type: delta.quantityChange > 0 ? 'return' : 'adjustment',
        quantityChange: delta.quantityChange,
        previousStock: delta.previousStock,
        newStock: delta.newStock,
        reason: clampStr(
          `Sale edit ${versionState.receiptNumber} (ref ${versionState.originalReceiptNumber}): ${reason}`,
          240
        ),
        performedBy: user.uid,
        performedByName: editorName,
        createdAt: serverTimestamp(),
      });
    }

    // Sync admin-only SaleFinancial snapshot (updated receipt number, cost, direct cost, profit)
    if (context.isOwnerOrAdmin) {
      const itemCosts = updates.items.map((item) => {
        const unitCost = clampNonNeg(item.costPrice ?? context.productsMap[item.productId]?.purchasePrice ?? 0);
        const qty = Math.max(1, Number(item.qty) || 1);
        return {
          productId: item.productId || 'custom',
          unitCost,
          qty,
          totalCost: clampNonNeg(unitCost * qty),
        };
      });
      const totalCost = clampNonNeg(itemCosts.reduce((s, c) => s + c.totalCost, 0));
      const profit = updates.status === 'cancelled' ? 0 : totalAmount - totalCost - directCost;
      if (context.saleFinancial) {
        batch.update(
          doc(db, 'tenants', tenantId, 'saleFinancials', sale.id),
          stripUndefinedDeep({
            receiptNumber: versionState.receiptNumber,
            totalCost,
            directCost,
            totalSales: updates.status === 'cancelled' ? 0 : totalAmount,
            profit,
            itemCosts,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        batch.set(
          doc(db, 'tenants', tenantId, 'saleFinancials', sale.id),
          stripUndefinedDeep({
            tenantId,
            saleId: sale.id,
            receiptNumber: versionState.receiptNumber,
            totalCost,
            directCost,
            totalSales: updates.status === 'cancelled' ? 0 : totalAmount,
            profit,
            itemCosts,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    // Sync linked Debt (Owner/Admin can update/reopen even previously settled debts), or create one if balanceDue > 0
    let activeDebtId = context.linkedDebt?.id || '';
    if (context.linkedDebt) {
      const nextDebtBal = updates.status === 'cancelled' ? 0 : clampNonNeg(balanceDue);
      const nextDebtOriginal = clampNonNeg(Math.max(context.linkedDebt.originalAmount || 0, nextDebtBal + amountPaid));
      const nextDebtStatus: 'open' | 'partial' | 'settled' =
        nextDebtBal <= 0 ? 'settled' : amountPaid > 0 ? 'partial' : 'open';
      const debtPatch: Record<string, unknown> = {
        balance: nextDebtBal,
        amountPaid: clampNonNeg(amountPaid),
        status: nextDebtStatus,
        notes: clampStr(`Synced after sale edit ${versionState.receiptNumber} (${reason})`, FIELD_LIMITS.NOTES_MAX),
        updatedAt: serverTimestamp(),
      };
      if (context.isOwnerOrAdmin) {
        debtPatch.customerName = cleanCustomerName;
        debtPatch.customerPhone = cleanCustomerPhone;
        debtPatch.originalAmount = nextDebtOriginal;
      }
      if (context.isOwnerOrAdmin || context.linkedDebt.status !== 'settled') {
        batch.update(doc(db, 'tenants', tenantId, 'debts', context.linkedDebt.id), stripUndefinedDeep(debtPatch));
      }
    } else if (balanceDue > 0 && updates.status !== 'cancelled') {
      activeDebtId = generateSafeId('debt');
      batch.set(
        doc(db, 'tenants', tenantId, 'debts', activeDebtId),
        stripUndefinedDeep({
          tenantId,
          customerId: updates.customerId || '',
          customerName: cleanCustomerName,
          customerPhone: cleanCustomerPhone,
          saleId: sale.id,
          originalAmount: balanceDue,
          amountPaid: 0,
          balance: balanceDue,
          dueDate: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
          status: 'open',
          notes: clampStr(`Balance after editing receipt ${versionState.receiptNumber}`, FIELD_LIMITS.NOTES_MAX),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }

    // Record a debtPayments audit entry ONLY if a brand-new additional payment was collected during edit
    if (paymentRecon.addedPaymentRecord && paymentRecon.addedPaymentRecord.amount > 0) {
      const payId = generateSafeId('dpay');
      const expenseCompatibleMethod: ExpensePaymentMethod =
        paymentRecon.addedPaymentRecord.method === 'mobile_money' ||
        paymentRecon.addedPaymentRecord.method === 'bank_transfer' ||
        paymentRecon.addedPaymentRecord.method === 'card' ||
        paymentRecon.addedPaymentRecord.method === 'cash'
          ? paymentRecon.addedPaymentRecord.method
          : 'other';
      batch.set(
        doc(db, 'tenants', tenantId, 'debtPayments', payId),
        stripUndefinedDeep({
          tenantId,
          debtId: activeDebtId && context.linkedDebt ? activeDebtId : '',
          saleId: sale.id,
          customerId: updates.customerId || '',
          customerName: cleanCustomerName,
          amount: paymentRecon.addedPaymentRecord.amount,
          paymentMethod: expenseCompatibleMethod,
          source: context.linkedDebt ? 'debt_repayment' : 'sale_payment',
          purpose: useOverride ? 'adjustment' : balanceDue <= 0 ? 'current_sale' : 'partial_payment',
          reference: clampStr(paymentRecon.addedPaymentRecord.reference || versionState.receiptNumber, 120),
          paidDate: (paymentRecon.addedPaymentRecord.paidAt || '').slice(0, 10) || todayIsoDate(),
          notes: clampStr(`Payment recorded during sale edit ${versionState.receiptNumber}: ${reason}`, FIELD_LIMITS.NOTES_MAX),
          recordedByUid: user.uid,
          recordedByName: editorName,
          createdAt: serverTimestamp(),
        })
      );
    }

    // Reconcile Customer totals (handles both same customer and customer reassignment)
    if (context.customersMap) {
      const oldCustId = sale.customerId || '';
      const newCustId = updates.customerId || '';
      const oldActiveTotal = sale.status === 'cancelled' ? 0 : clampNonNeg(sale.totalAmount);
      const oldActiveBal = sale.status === 'cancelled' ? 0 : clampNonNeg(sale.balanceDue);
      const newActiveTotal = updates.status === 'cancelled' ? 0 : totalAmount;
      const newActiveBal = updates.status === 'cancelled' ? 0 : balanceDue;

      if (oldCustId && oldCustId === newCustId && context.customersMap[oldCustId]) {
        const cust = context.customersMap[oldCustId];
        const purchaseDelta = newActiveTotal - oldActiveTotal;
        const debtDelta = newActiveBal - oldActiveBal;
        if (purchaseDelta !== 0 || debtDelta !== 0) {
          batch.update(doc(db, 'tenants', tenantId, 'customers', oldCustId), {
            totalPurchases: clampNonNeg((cust.totalPurchases || 0) + purchaseDelta),
            totalDebt: clampNonNeg((cust.totalDebt || 0) + debtDelta),
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        if (oldCustId && context.customersMap[oldCustId]) {
          const oldCust = context.customersMap[oldCustId];
          batch.update(doc(db, 'tenants', tenantId, 'customers', oldCustId), {
            totalPurchases: clampNonNeg((oldCust.totalPurchases || 0) - oldActiveTotal),
            totalDebt: clampNonNeg((oldCust.totalDebt || 0) - oldActiveBal),
            updatedAt: serverTimestamp(),
          });
        }
        if (newCustId && context.customersMap[newCustId]) {
          const newCust = context.customersMap[newCustId];
          batch.update(doc(db, 'tenants', tenantId, 'customers', newCustId), {
            totalPurchases: clampNonNeg((newCust.totalPurchases || 0) + newActiveTotal),
            totalDebt: clampNonNeg((newCust.totalDebt || 0) + newActiveBal),
            customerType: 'existing',
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'EDIT_SALE_FULL',
      entityType: 'sale',
      entityId: sale.id,
      summary: `Edited sale ${versionState.originalReceiptNumber} -> ${versionState.receiptNumber} (v${versionState.receiptVersion}) (${cleanCustomerName}) — Reason: ${reason}`,
      previousValue: JSON.stringify({
        rcp: sale.receiptNumber,
        v: sale.receiptVersion || 1,
        customer: sale.customerName,
        date: sale.saleDate,
        total: sale.totalAmount,
        paid: sale.amountPaid,
        bal: sale.balanceDue,
        items: sale.items.length,
        status: sale.status,
      }).slice(0, 390),
      newValue: JSON.stringify({
        rcp: versionState.receiptNumber,
        v: versionState.receiptVersion,
        customer: cleanCustomerName,
        date: cleanSaleDate,
        total: totalAmount,
        paid: amountPaid,
        bal: balanceDue,
        items: sanitizedItems.length,
        status: updates.status,
        stockDeltas: stockDeltas.length,
      }).slice(0, 390),
    });

    const updatedSale: Sale = {
      ...sale,
      receiptNumber: versionState.receiptNumber,
      originalReceiptNumber: versionState.originalReceiptNumber,
      receiptVersion: versionState.receiptVersion,
      receiptVersions: versionState.receiptVersions,
      customerId: updates.customerId || '',
      customerName: cleanCustomerName,
      customerPhone: cleanCustomerPhone,
      customerLocation: cleanCustomerLocation,
      saleDate: cleanSaleDate,
      items: sanitizedItems,
      itemsDescription,
      subtotal,
      discount,
      vatEnabled: vatCalc.vatEnabled,
      vatMode: vatCalc.vatMode,
      vatRate: vatCalc.vatRate,
      vatAmount: vatCalc.vatAmount,
      directCost,
      totalAmount,
      amountPaid,
      balanceDue,
      payments: paymentRecon.payments,
      paymentMethod: updates.paymentMethod,
      paymentStatus,
      status: updates.status,
      fulfilmentType: updates.fulfilmentType ?? sale.fulfilmentType,
      deliveryInfo: updates.deliveryInfo !== undefined ? clampStr(updates.deliveryInfo, FIELD_LIMITS.ADDRESS_MAX) : sale.deliveryInfo,
      notes: cleanNotes,
      lastEditedBy: editorName,
      lastEditedByUid: user.uid,
      lastEditedAtIso: nowIso,
      lastEditedReason: clampStr(reason, 300),
    };

    return {
      sale: updatedSale,
      receiptNumber: versionState.receiptNumber,
      originalReceiptNumber: versionState.originalReceiptNumber,
      receiptVersion: versionState.receiptVersion,
      totalAmount,
      balanceDue,
      paymentStatus,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// ALLOCATED CUSTOMER PAYMENTS (PURPOSE-AWARE DEBT LEDGER)
// =========================================================

export async function recordAllocatedPayment(
  tenantId: string,
  input: {
    customerId: string;
    customerName: string;
    amount: number;
    paymentMethod: ExpensePaymentMethod;
    purpose: PaymentPurpose;
    debtId?: string;
    saleId?: string;
    invoiceId?: string;
    reference: string;
    paidDate: string;
    notes: string;
  },
  linkedDebt?: Debt | null,
  linkedCustomer?: Customer | null
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const amt = clampNonNeg(input.amount);
  if (amt <= 0) throw new Error('Payment amount must be greater than 0.');

  const paymentId = generateSafeId('pay');
  const recordedByName = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const path = `tenants/${tenantId}/debtPayments/${paymentId}`;

  const mappedSource: 'debt_repayment' | 'sale_payment' | 'advance_payment' =
    input.purpose === 'advance_payment'
      ? 'advance_payment'
      : input.purpose === 'current_sale'
        ? 'sale_payment'
        : 'debt_repayment';

  try {
    const batch = writeBatch(db);
    const payload: Record<string, unknown> = {
      tenantId,
      debtId: linkedDebt ? linkedDebt.id : input.debtId || '',
      customerId: input.customerId || '',
      customerName: clampStr(input.customerName, FIELD_LIMITS.NAME_MAX),
      amount: amt,
      paymentMethod: input.paymentMethod,
      reference: clampStr(input.reference || `PAY-${Date.now().toString().slice(-6)}`, 120),
      paidDate: clampStr(input.paidDate || todayIsoDate(), 32),
      source: mappedSource,
      purpose: input.purpose,
      notes: clampStr(input.notes, FIELD_LIMITS.NOTES_MAX),
      status: input.purpose === 'reversal' ? 'reversed' : 'active',
      recordedByUid: user.uid,
      recordedByName,
      createdAt: serverTimestamp(),
    };
    if (input.saleId) payload.saleId = sanitizeId(input.saleId, 'sale');
    if (input.invoiceId) payload.invoiceId = sanitizeId(input.invoiceId, 'inv');

    batch.set(doc(db, 'tenants', tenantId, 'debtPayments', paymentId), payload);

    // Only reduce linkedDebt balance for genuine debt repayments / partial payments / adjustments
    if (
      linkedDebt &&
      linkedDebt.status !== 'settled' &&
      (input.purpose === 'previous_debt' || input.purpose === 'partial_payment' || input.purpose === 'adjustment')
    ) {
      const applied = Math.min(linkedDebt.balance, amt);
      const nextPaid = clampNonNeg(linkedDebt.amountPaid + applied);
      const nextBal = clampNonNeg(linkedDebt.balance - applied);
      const nextStatus: 'open' | 'partial' | 'settled' =
        nextBal <= 0 ? 'settled' : nextPaid > 0 ? 'partial' : 'open';
      batch.update(doc(db, 'tenants', tenantId, 'debts', linkedDebt.id), {
        amountPaid: nextPaid,
        balance: nextBal,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      if (linkedCustomer) {
        batch.update(doc(db, 'tenants', tenantId, 'customers', linkedCustomer.id), {
          totalDebt: clampNonNeg(linkedCustomer.totalDebt - applied),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'RECORD_ALLOCATED_PAYMENT',
      entityType: 'debtPayment',
      entityId: paymentId,
      summary: `${input.purpose} payment of ${amt} for ${input.customerName} (${input.paymentMethod})`,
    });
    return paymentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// =========================================================
// CUSTOM EXPENSE CATEGORIES CRUD
// =========================================================

export async function listExpenseCategories(tenantId: string): Promise<ExpenseCategory[]> {
  const path = `tenants/${tenantId}/expenseCategories`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'expenseCategories'), limit(150));
    const snap = await getDocs(q);
    return mapDocs<ExpenseCategory>(snap).sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createExpenseCategory(
  tenantId: string,
  input: { name: string; description?: string; isSystem?: boolean }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const cleanName = clampStr(input.name.trim(), 80);
  if (!cleanName) throw new Error('Category name is required.');
  const catId = generateSafeId('ecat');
  const path = `tenants/${tenantId}/expenseCategories/${catId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'expenseCategories', catId), {
      tenantId,
      name: cleanName,
      description: clampStr(input.description || '', 300),
      isActive: true,
      isSystem: Boolean(input.isSystem),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'CREATE_EXPENSE_CATEGORY',
      entityType: 'expenseCategory',
      entityId: catId,
      summary: `Created expense category "${cleanName}"`,
    });
    return catId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateExpenseCategory(
  tenantId: string,
  catId: string,
  updates: { name?: string; description?: string; isActive?: boolean },
  previousName?: string,
  relatedExpenses?: Expense[]
): Promise<void> {
  const path = `tenants/${tenantId}/expenseCategories/${catId}`;
  try {
    const batch = writeBatch(db);
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) patch.name = clampStr(updates.name.trim(), 80);
    if (updates.description !== undefined) patch.description = clampStr(updates.description, 300);
    if (updates.isActive !== undefined) patch.isActive = updates.isActive;
    batch.update(doc(db, 'tenants', tenantId, 'expenseCategories', catId), patch);

    // If renamed, safely update historical expenses referencing the old name so reports stay consistent
    if (updates.name && previousName && updates.name.trim() !== previousName && relatedExpenses?.length) {
      const nextName = clampStr(updates.name.trim(), 80);
      for (const exp of relatedExpenses.filter((e) => e.category === previousName).slice(0, 400)) {
        batch.update(doc(db, 'tenants', tenantId, 'expenses', exp.id), {
          category: nextName,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_EXPENSE_CATEGORY',
      entityType: 'expenseCategory',
      entityId: catId,
      summary: `Updated expense category "${updates.name || previousName || catId}" (active=${updates.isActive ?? true})`,
      previousValue: previousName || '',
      newValue: updates.name || '',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteOrReassignExpenseCategory(
  tenantId: string,
  category: ExpenseCategory,
  expensesInCategory: Expense[],
  reassignToCategoryName?: string,
  allowDirectDeleteWithHistory = true
): Promise<{ mode: 'deleted' | 'deactivated' | 'reassigned_and_deleted'; reassignedCount: number }> {
  const path = `tenants/${tenantId}/expenseCategories/${category.id}`;
  try {
    if (expensesInCategory.length > 0 && !reassignToCategoryName && !allowDirectDeleteWithHistory) {
      await updateDoc(doc(db, 'tenants', tenantId, 'expenseCategories', category.id), {
        isActive: false,
        updatedAt: serverTimestamp(),
      });
      await logAuditEvent({
        tenantId,
        action: 'DEACTIVATE_EXPENSE_CATEGORY',
        entityType: 'expenseCategory',
        entityId: category.id,
        summary: `Deactivated expense category "${category.name}" (referenced by ${expensesInCategory.length} expenses)`,
      });
      return { mode: 'deactivated', reassignedCount: 0 };
    }

    const batch = writeBatch(db);
    let reassignedCount = 0;
    if (expensesInCategory.length > 0 && reassignToCategoryName) {
      const targetName = clampStr(reassignToCategoryName.trim(), 80);
      for (const exp of expensesInCategory.slice(0, 400)) {
        batch.update(doc(db, 'tenants', tenantId, 'expenses', exp.id), {
          category: targetName,
          updatedAt: serverTimestamp(),
        });
        reassignedCount += 1;
      }
    }
    batch.delete(doc(db, 'tenants', tenantId, 'expenseCategories', category.id));
    await batch.commit();

    await logAuditEvent({
      tenantId,
      action: 'DELETE_EXPENSE_CATEGORY',
      entityType: 'expenseCategory',
      entityId: category.id,
      summary: `Deleted expense category "${category.name}"${
        reassignedCount > 0
          ? ` (reassigned ${reassignedCount} expenses to "${reassignToCategoryName}")`
          : expensesInCategory.length > 0
            ? ` (${expensesInCategory.length} historical expense records preserved intact)`
            : ''
      }`,
    });
    return {
      mode: reassignedCount > 0 ? 'reassigned_and_deleted' : 'deleted',
      reassignedCount,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// PATIENT DOSAGE FOLLOW-UP SYSTEM (DAY 10, DAY 20, DAY 30)
// =========================================================

export async function listDosageFollowUps(tenantId: string, maxRows = 300): Promise<DosageFollowUp[]> {
  const path = `tenants/${tenantId}/dosageFollowUps`;
  try {
    const q = query(
      collection(db, 'tenants', tenantId, 'dosageFollowUps'),
      orderBy('createdAt', 'desc'),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return mapDocs<DosageFollowUp>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createDosageFollowUp(
  tenantId: string,
  shopName: string,
  input: {
    customerId?: string;
    patientName: string;
    phone: string;
    productId?: string;
    productName: string;
    dosageDate: string;
    firstMedicineDate?: string;
    notes: string;
    responsibleStaffUid?: string;
    responsibleStaffName?: string;
    consentGiven: boolean;
    preferredChannel: 'whatsapp' | 'sms' | 'call';
    lang?: SiteLanguage;
    preferredLanguage?: FollowUpLanguage;
    scheduleType?: DosageScheduleType;
    intervalDays?: number;
    customMilestoneDays?: number[];
    recurring?: boolean;
    maxCycles?: number;
    scheduleApproved?: boolean;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const dosageId = generateSafeId('dos');
  const path = `tenants/${tenantId}/dosageFollowUps/${dosageId}`;
  const cleanDate = clampStr(input.firstMedicineDate || input.dosageDate || todayIsoDate(), 32);
  const staffName = clampStr(input.responsibleStaffName || user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const chosenLang: FollowUpLanguage = input.preferredLanguage || input.lang || 'sw';
  const scheduleType: DosageScheduleType = input.scheduleType || 'milestones_10_20_30';
  const intervalDays = input.intervalDays ? Math.max(1, Math.min(180, Math.round(input.intervalDays))) : undefined;
  const customMilestoneDays = Array.isArray(input.customMilestoneDays)
    ? Array.from(
        new Set(
          input.customMilestoneDays
            .map((n) => Math.round(Number(n)))
            .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365)
        )
      )
        .sort((a, b) => a - b)
        .slice(0, 12)
    : undefined;
  const recurring = Boolean(input.recurring);
  const maxCycles = recurring ? Math.max(1, Math.min(12, Math.round(Number(input.maxCycles) || 3))) : 1;
  const milestones = computeDosageMilestones(
    cleanDate,
    input.patientName,
    input.productName,
    shopName,
    chosenLang
  );
  const reminders = generateDosageRemindersFromStartDate({
    firstMedicineDate: cleanDate,
    patientName: input.patientName,
    productName: input.productName,
    shopName,
    lang: chosenLang,
    scheduleType,
    intervalDays,
    customMilestoneDays,
    recurring,
    maxCycles,
    currentCycle: 1,
    planStatus: 'active',
    todayIso: todayIsoDate(),
  });

  try {
    const payload: Record<string, unknown> = {
      tenantId,
      customerId: input.customerId || '',
      patientName: clampStr(input.patientName, FIELD_LIMITS.NAME_MAX),
      phone: clampStr(input.phone, FIELD_LIMITS.PHONE_MAX),
      productName: clampStr(input.productName, FIELD_LIMITS.PRODUCT_NAME_MAX),
      dosageDate: cleanDate,
      firstMedicineDate: cleanDate,
      preferredLanguage: chosenLang,
      scheduleType,
      recurring,
      maxCycles,
      currentCycle: 1,
      planStatus: 'active',
      scheduleApproved: input.scheduleApproved !== false,
      scheduleApprovedByUid: user.uid,
      scheduleApprovedByName: staffName,
      scheduleApprovedAtIso: new Date().toISOString(),
      reminders: stripUndefinedDeep(reminders),
      notes: clampStr(input.notes, 600),
      responsibleStaffUid: input.responsibleStaffUid || user.uid,
      responsibleStaffName: staffName,
      consentGiven: Boolean(input.consentGiven),
      preferredChannel: input.preferredChannel,
      milestones: stripUndefinedDeep(milestones),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.productId) payload.productId = sanitizeId(input.productId, 'prod');
    if (intervalDays) payload.intervalDays = intervalDays;
    if (customMilestoneDays && customMilestoneDays.length > 0) {
      payload.customMilestoneDays = customMilestoneDays;
    }

    await setDoc(doc(db, 'tenants', tenantId, 'dosageFollowUps', dosageId), payload);

    // Automatically persist preferredLanguage on linked customer record when available
    if (input.customerId) {
      updateCustomerPreferredLanguage(tenantId, input.customerId, chosenLang).catch(() => {});
    }

    await logAuditEvent({
      tenantId,
      action: 'CREATE_DOSAGE_FOLLOWUP',
      entityType: 'dosageFollowUp',
      entityId: dosageId,
      summary: `Created ${scheduleType} dosage schedule (${chosenLang.toUpperCase()}) for ${input.patientName} (${input.productName}, start ${cleanDate})`,
    });
    return dosageId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDosageMilestone(
  tenantId: string,
  dosage: DosageFollowUp,
  milestoneKey: DosageMilestoneKey,
  patch: Partial<DosageMilestone>
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const path = `tenants/${tenantId}/dosageFollowUps/${dosage.id}`;
  const cleanPatch = stripUndefinedDeep(patch);
  const nextMilestones: Record<DosageMilestoneKey, DosageMilestone> = {
    ...dosage.milestones,
    [milestoneKey]: {
      ...dosage.milestones[milestoneKey],
      ...cleanPatch,
    },
  };

  // Mirror update into reminders[] if present so legacy and automatic reminder lists stay 100% synced
  const dayNum = milestoneKey === 'day_10' ? 10 : milestoneKey === 'day_20' ? 20 : 30;
  const targetEventKey = `cycle1_day${dayNum}`;
  const updateBody: Record<string, unknown> = {
    milestones: stripUndefinedDeep(nextMilestones),
    updatedAt: serverTimestamp(),
  };

  if (patch.language === 'sw' || patch.language === 'en') {
    updateBody.preferredLanguage = patch.language;
    if (dosage.customerId) {
      updateCustomerPreferredLanguage(tenantId, dosage.customerId, patch.language).catch(() => {});
    }
  }

  if (Array.isArray(dosage.reminders) && dosage.reminders.length > 0) {
    const nextReminders = dosage.reminders.map((r) => {
      if (r.eventKey !== targetEventKey) return r;
      const mappedStatus =
        patch.status === 'approved_sent'
          ? 'approved_sent'
          : patch.status === 'cancelled'
            ? 'cancelled'
            : r.status;
      return stripUndefinedDeep({
        ...r,
        status: mappedStatus,
        messageBody: patch.messageBody ?? r.messageBody,
        language: patch.language ?? r.language,
        channel: patch.channel ?? r.channel,
        approvedByUid: patch.approvedByUid ?? r.approvedByUid,
        approvedByName: patch.approvedByName ?? r.approvedByName,
        approvedAt: patch.approvedAt ?? r.approvedAt,
        sentAt: patch.sentAt ?? r.sentAt,
        deliveryStatus: patch.deliveryStatus ?? r.deliveryStatus,
        deliveryError: patch.deliveryError ?? r.deliveryError,
      });
    });
    updateBody.reminders = nextReminders;
  }

  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'dosageFollowUps', dosage.id), updateBody);
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_DOSAGE_MILESTONE',
      entityType: 'dosageFollowUp',
      entityId: dosage.id,
      summary: `Dosage ${milestoneKey} for ${dosage.patientName}: status=${patch.status || dosage.milestones[milestoneKey].status}, delivery=${patch.deliveryStatus || 'n/a'}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateDosageReminderEvent(
  tenantId: string,
  shopName: string,
  dosage: DosageFollowUp,
  eventKey: string,
  patch: Partial<DosageReminderEvent>
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const path = `tenants/${tenantId}/dosageFollowUps/${dosage.id}`;
  const cleanPatch = stripUndefinedDeep(patch);
  const baseReminders =
    Array.isArray(dosage.reminders) && dosage.reminders.length > 0
      ? dosage.reminders
      : generateDosageRemindersFromStartDate({
          firstMedicineDate: dosage.firstMedicineDate || dosage.dosageDate,
          patientName: dosage.patientName,
          productName: dosage.productName,
          shopName,
          lang: dosage.preferredLanguage || 'sw',
          scheduleType: dosage.scheduleType || 'milestones_10_20_30',
          intervalDays: dosage.intervalDays,
          customMilestoneDays: dosage.customMilestoneDays,
          recurring: dosage.recurring,
          maxCycles: dosage.maxCycles,
          currentCycle: dosage.currentCycle || 1,
          planStatus: dosage.planStatus || 'active',
          todayIso: todayIsoDate(),
        });

  let updatedReminders: DosageReminderEvent[] = baseReminders.map((r) =>
    r.eventKey === eventKey ? (stripUndefinedDeep({ ...r, ...cleanPatch }) as DosageReminderEvent) : r
  );

  let nextCycle = dosage.currentCycle || 1;
  let nextPlanStatus: DosagePlanStatus = dosage.planStatus || 'active';

  // If recurring is enabled and all current reminders are completed/sent, automatically queue next cycle
  if (
    dosage.recurring &&
    nextPlanStatus === 'active' &&
    updatedReminders.every((r) => r.status === 'approved_sent' || r.status === 'completed')
  ) {
    const maxCycles = Math.max(1, Math.min(12, Number(dosage.maxCycles) || 3));
    if (nextCycle < maxCycles) {
      updatedReminders = generateDosageRemindersFromStartDate({
        firstMedicineDate: dosage.firstMedicineDate || dosage.dosageDate,
        patientName: dosage.patientName,
        productName: dosage.productName,
        shopName,
        lang: patch.language || dosage.preferredLanguage || 'sw',
        scheduleType: dosage.scheduleType || 'milestones_10_20_30',
        intervalDays: dosage.intervalDays,
        customMilestoneDays: dosage.customMilestoneDays,
        recurring: true,
        maxCycles,
        currentCycle: nextCycle,
        planStatus: 'active',
        existingReminders: updatedReminders,
        todayIso: todayIsoDate(),
      });
      nextCycle = Math.min(maxCycles, Math.max(...updatedReminders.map((r) => r.cycleNumber)));
    } else {
      nextPlanStatus = 'completed';
    }
  } else if (
    !dosage.recurring &&
    updatedReminders.length > 0 &&
    updatedReminders.every(
      (r) => r.status === 'approved_sent' || r.status === 'completed' || r.status === 'cancelled'
    )
  ) {
    nextPlanStatus = 'completed';
  }

  const updateBody: Record<string, unknown> = {
    reminders: stripUndefinedDeep(updatedReminders),
    currentCycle: nextCycle,
    planStatus: nextPlanStatus,
    updatedAt: serverTimestamp(),
  };

  if (patch.language === 'sw' || patch.language === 'en') {
    updateBody.preferredLanguage = patch.language;
    if (dosage.customerId) {
      updateCustomerPreferredLanguage(tenantId, dosage.customerId, patch.language).catch(() => {});
    }
  }

  // Mirror cycle1 day_10/20/30 into legacy milestones map for backward compatibility
  const matchLegacy = /^cycle1_day(10|20|30)$/.exec(eventKey);
  if (matchLegacy && dosage.milestones) {
    const mKey = `day_${matchLegacy[1]}` as DosageMilestoneKey;
    if (dosage.milestones[mKey]) {
      const legacyStatus =
        patch.status === 'approved_sent' || patch.status === 'completed'
          ? 'approved_sent'
          : patch.status === 'cancelled'
            ? 'cancelled'
            : dosage.milestones[mKey].status;
      updateBody.milestones = stripUndefinedDeep({
        ...dosage.milestones,
        [mKey]: {
          ...dosage.milestones[mKey],
          status: legacyStatus,
          messageBody: patch.messageBody ?? dosage.milestones[mKey].messageBody,
          language: patch.language ?? dosage.milestones[mKey].language,
          channel: patch.channel ?? dosage.milestones[mKey].channel,
          approvedByUid: patch.approvedByUid ?? dosage.milestones[mKey].approvedByUid,
          approvedByName: patch.approvedByName ?? dosage.milestones[mKey].approvedByName,
          approvedAt: patch.approvedAt ?? dosage.milestones[mKey].approvedAt,
          sentAt: patch.sentAt ?? dosage.milestones[mKey].sentAt,
          deliveryStatus: patch.deliveryStatus ?? dosage.milestones[mKey].deliveryStatus,
          deliveryError: patch.deliveryError ?? dosage.milestones[mKey].deliveryError,
        },
      });
    }
  }

  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'dosageFollowUps', dosage.id), updateBody);
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_DOSAGE_REMINDER',
      entityType: 'dosageFollowUp',
      entityId: dosage.id,
      summary: `Dosage reminder ${eventKey} for ${dosage.patientName}: status=${patch.status || 'updated'}, delivery=${patch.deliveryStatus || 'n/a'}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Pause, resume, reschedule, cancel, or update language on a Patient Dosage Plan
 * while preserving all already-sent history and preventing duplicate reminders.
 */
export async function updateDosageFollowUpPlan(
  tenantId: string,
  shopName: string,
  dosage: DosageFollowUp,
  updates: {
    planStatus?: DosagePlanStatus;
    firstMedicineDate?: string;
    preferredLanguage?: FollowUpLanguage;
    scheduleType?: DosageScheduleType;
    intervalDays?: number;
    customMilestoneDays?: number[];
    recurring?: boolean;
    maxCycles?: number;
    consentGiven?: boolean;
    scheduleApproved?: boolean;
    notes?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const path = `tenants/${tenantId}/dosageFollowUps/${dosage.id}`;
  const nextStatus: DosagePlanStatus = updates.planStatus || dosage.planStatus || 'active';
  const nextStart = clampStr(
    updates.firstMedicineDate || dosage.firstMedicineDate || dosage.dosageDate,
    32
  );
  const nextLang: FollowUpLanguage = updates.preferredLanguage || dosage.preferredLanguage || 'sw';
  const nextScheduleType: DosageScheduleType =
    updates.scheduleType || dosage.scheduleType || 'milestones_10_20_30';
  const nextIntervalDays =
    updates.intervalDays !== undefined ? updates.intervalDays : dosage.intervalDays;
  const nextCustomDays =
    updates.customMilestoneDays !== undefined
      ? updates.customMilestoneDays
      : dosage.customMilestoneDays;
  const nextRecurring = updates.recurring !== undefined ? updates.recurring : Boolean(dosage.recurring);
  const nextMaxCycles =
    updates.maxCycles !== undefined ? updates.maxCycles : dosage.maxCycles || (nextRecurring ? 3 : 1);

  const nextReminders = generateDosageRemindersFromStartDate({
    firstMedicineDate: nextStart,
    patientName: dosage.patientName,
    productName: dosage.productName,
    shopName,
    lang: nextLang,
    scheduleType: nextScheduleType,
    intervalDays: nextIntervalDays,
    customMilestoneDays: nextCustomDays,
    recurring: nextRecurring,
    maxCycles: nextMaxCycles,
    currentCycle: dosage.currentCycle || 1,
    planStatus: nextStatus,
    existingReminders: dosage.reminders,
    todayIso: todayIsoDate(),
  });

  // Also refresh unsent legacy milestones dates/language if rescheduled
  const freshLegacy = computeDosageMilestones(
    nextStart,
    dosage.patientName,
    dosage.productName,
    shopName,
    nextLang
  );
  const mergedLegacy: Record<DosageMilestoneKey, DosageMilestone> = {
    day_10:
      dosage.milestones?.day_10?.status === 'approved_sent'
        ? dosage.milestones.day_10
        : {
            ...freshLegacy.day_10,
            status: nextStatus === 'cancelled' ? 'cancelled' : dosage.milestones?.day_10?.status || 'pending',
          },
    day_20:
      dosage.milestones?.day_20?.status === 'approved_sent'
        ? dosage.milestones.day_20
        : {
            ...freshLegacy.day_20,
            status: nextStatus === 'cancelled' ? 'cancelled' : dosage.milestones?.day_20?.status || 'pending',
          },
    day_30:
      dosage.milestones?.day_30?.status === 'approved_sent'
        ? dosage.milestones.day_30
        : {
            ...freshLegacy.day_30,
            status: nextStatus === 'cancelled' ? 'cancelled' : dosage.milestones?.day_30?.status || 'pending',
          },
  };

  const patchBody: Record<string, unknown> = {
    dosageDate: nextStart,
    firstMedicineDate: nextStart,
    preferredLanguage: nextLang,
    scheduleType: nextScheduleType,
    recurring: nextRecurring,
    maxCycles: nextMaxCycles,
    planStatus: nextStatus,
    reminders: stripUndefinedDeep(nextReminders),
    milestones: stripUndefinedDeep(mergedLegacy),
    updatedAt: serverTimestamp(),
  };
  if (nextIntervalDays) patchBody.intervalDays = Math.max(1, Math.min(180, Math.round(nextIntervalDays)));
  if (nextCustomDays && nextCustomDays.length > 0) patchBody.customMilestoneDays = nextCustomDays;
  if (updates.consentGiven !== undefined) patchBody.consentGiven = Boolean(updates.consentGiven);
  if (updates.scheduleApproved !== undefined) {
    patchBody.scheduleApproved = Boolean(updates.scheduleApproved);
    if (updates.scheduleApproved) {
      patchBody.scheduleApprovedByUid = user.uid;
      patchBody.scheduleApprovedByName = clampStr(user.displayName || user.email || 'Admin', FIELD_LIMITS.NAME_MAX);
      patchBody.scheduleApprovedAtIso = new Date().toISOString();
    }
  }
  if (updates.notes !== undefined) patchBody.notes = clampStr(updates.notes, 600);

  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'dosageFollowUps', dosage.id), patchBody);
    if (updates.preferredLanguage && dosage.customerId) {
      updateCustomerPreferredLanguage(tenantId, dosage.customerId, nextLang).catch(() => {});
    }
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_DOSAGE_PLAN',
      entityType: 'dosageFollowUp',
      entityId: dosage.id,
      previousValue: `status=${dosage.planStatus || 'active'}, start=${dosage.dosageDate}, lang=${dosage.preferredLanguage || 'sw'}`,
      newValue: `status=${nextStatus}, start=${nextStart}, lang=${nextLang}`,
      summary: `Updated dosage plan for ${dosage.patientName} (${dosage.productName}): status=${nextStatus}, start=${nextStart}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteDosageFollowUp(tenantId: string, dosageId: string): Promise<void> {
  const path = `tenants/${tenantId}/dosageFollowUps/${dosageId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'dosageFollowUps', dosageId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// 72-HOUR NON-PURCHASING CUSTOMER FOLLOW-UPS
// =========================================================

export async function listNoPurchaseFollowUps(tenantId: string, maxRows = 300): Promise<NoPurchaseFollowUp[]> {
  const path = `tenants/${tenantId}/noPurchaseFollowUps`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'noPurchaseFollowUps'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<NoPurchaseFollowUp>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertNoPurchaseFollowUp(
  tenantId: string,
  input: {
    customerId: string;
    customerName: string;
    phone: string;
    registeredAt: string;
    dueAt: string;
    status: NoPurchaseFollowUp['status'];
    messageBody: string;
    channel: 'whatsapp' | 'sms';
    approvedByUid?: string;
    approvedByName?: string;
    handledAt?: string;
    deliveryStatus?: NoPurchaseFollowUp['deliveryStatus'];
  }
): Promise<string> {
  const followUpId = sanitizeId(`np72_${input.customerId}`, 'np72');
  const ref = doc(db, 'tenants', tenantId, 'noPurchaseFollowUps', followUpId);
  const path = `tenants/${tenantId}/noPurchaseFollowUps/${followUpId}`;
  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      const updatePatch: Record<string, unknown> = {
        status: input.status,
        messageBody: clampStr(input.messageBody, FIELD_LIMITS.MESSAGE_MAX),
        channel: input.channel,
        updatedAt: serverTimestamp(),
      };
      if (input.approvedByUid) updatePatch.approvedByUid = input.approvedByUid;
      if (input.approvedByName) updatePatch.approvedByName = clampStr(input.approvedByName, FIELD_LIMITS.NAME_MAX);
      if (input.handledAt) updatePatch.handledAt = clampStr(input.handledAt, 40);
      if (input.deliveryStatus) updatePatch.deliveryStatus = input.deliveryStatus;
      await updateDoc(ref, updatePatch);
    } else {
      const createPayload: Record<string, unknown> = {
        tenantId,
        customerId: input.customerId,
        customerName: clampStr(input.customerName, FIELD_LIMITS.NAME_MAX),
        phone: clampStr(input.phone, FIELD_LIMITS.PHONE_MAX),
        registeredAt: clampStr(input.registeredAt, 40),
        dueAt: clampStr(input.dueAt, 40),
        status: input.status,
        messageBody: clampStr(input.messageBody, FIELD_LIMITS.MESSAGE_MAX),
        channel: input.channel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (input.approvedByUid) createPayload.approvedByUid = input.approvedByUid;
      if (input.approvedByName) createPayload.approvedByName = clampStr(input.approvedByName, FIELD_LIMITS.NAME_MAX);
      if (input.handledAt) createPayload.handledAt = clampStr(input.handledAt, 40);
      if (input.deliveryStatus) createPayload.deliveryStatus = input.deliveryStatus;
      await setDoc(ref, createPayload);
    }
    return followUpId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function autoCloseNoPurchaseFollowUpForCustomer(tenantId: string, customerId: string): Promise<void> {
  if (!customerId) return;
  const followUpId = sanitizeId(`np72_${customerId}`, 'np72');
  const ref = doc(db, 'tenants', tenantId, 'noPurchaseFollowUps', followUpId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists() && snap.data().status === 'pending') {
      await updateDoc(ref, {
        status: 'auto_closed_purchased',
        handledAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // non-fatal background auto-close
  }
}

// =========================================================
// PROFORMA INVOICES, INVOICES & FINAL RECEIPTS (OPTIONAL 18% VAT)
// =========================================================

export async function listBillingDocuments(tenantId: string, maxRows = 300): Promise<BillingDocument[]> {
  const path = `tenants/${tenantId}/billingDocuments`;
  try {
    const q = query(
      collection(db, 'tenants', tenantId, 'billingDocuments'),
      orderBy('createdAt', 'desc'),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return mapDocs<BillingDocument>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createBillingDocument(
  tenantId: string,
  input: {
    docType: BillingDocType;
    docNumber?: string;
    linkedProformaId?: string;
    linkedInvoiceId?: string;
    linkedSaleId?: string;
    customerId: string;
    customerName: string;
    customerPhone: string;
    customerAddress: string;
    items: LineItem[];
    discount: number;
    vatMode: VatMode;
    vatRate?: number;
    amountPaid?: number;
    status?: BillingDocStatus;
    issueDate: string;
    dueDate: string;
    validUntil: string;
    paymentInstructions: string;
    payments?: BillingDocumentPayment[];
    notes: string;
  }
): Promise<BillingDocument> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (!input.items.length) throw new Error('Document must contain at least 1 line item.');

  const prefix = input.docType === 'proforma' ? 'PRO' : input.docType === 'invoice' ? 'INV' : 'RCT';
  const docId = generateSafeId(prefix.toLowerCase());
  const docNumber = clampStr(
    input.docNumber || `${prefix}-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`,
    64
  );
  const sanitizedItems: LineItem[] = input.items.map((i) =>
    sanitizeLineItemForFirestore(i, { stripCostPrice: true })
  );
  const subtotal = clampNonNeg(sanitizedItems.reduce((s, i) => s + i.total, 0));
  const discount = Math.min(subtotal, clampNonNeg(input.discount));
  const vatCalc = calculateVat(subtotal - discount, input.vatMode, input.vatRate ?? 18);
  const totalAmount = vatCalc.grandTotal;
  const amountPaid = input.docType === 'proforma' ? 0 : Math.min(totalAmount, clampNonNeg(input.amountPaid ?? 0));
  const balanceDue = clampNonNeg(totalAmount - amountPaid);
  const defaultStatus: BillingDocStatus =
    input.status ||
    (input.docType === 'proforma'
      ? 'issued'
      : balanceDue <= 0
        ? 'paid'
        : amountPaid > 0
          ? 'partially_paid'
          : 'issued');

  const createdByName = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const path = `tenants/${tenantId}/billingDocuments/${docId}`;

  const payload: Record<string, unknown> = {
    tenantId,
    docType: input.docType,
    docNumber,
    customerId: input.customerId || '',
    customerName: clampStr(input.customerName || 'Walk-in Customer', FIELD_LIMITS.NAME_MAX),
    customerPhone: clampStr(input.customerPhone || '', FIELD_LIMITS.PHONE_MAX),
    customerAddress: clampStr(input.customerAddress || '', FIELD_LIMITS.ADDRESS_MAX),
    items: sanitizedItems,
    subtotal,
    discount,
    vatEnabled: vatCalc.vatEnabled,
    vatMode: vatCalc.vatMode,
    vatRate: vatCalc.vatRate,
    vatAmount: vatCalc.vatAmount,
    totalAmount,
    amountPaid,
    balanceDue,
    status: defaultStatus,
    issueDate: clampStr(input.issueDate || todayIsoDate(), 32),
    dueDate: clampStr(input.dueDate || '', 32),
    validUntil: clampStr(input.validUntil || '', 32),
    paymentInstructions: clampStr(input.paymentInstructions || '', 400),
    payments: input.payments || [],
    notes: clampStr(input.notes || '', 500),
    isTraFiscal: false,
    createdByUid: user.uid,
    createdByName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.linkedProformaId) payload.linkedProformaId = sanitizeId(input.linkedProformaId, 'pro');
  if (input.linkedInvoiceId) payload.linkedInvoiceId = sanitizeId(input.linkedInvoiceId, 'inv');
  if (input.linkedSaleId) payload.linkedSaleId = sanitizeId(input.linkedSaleId, 'sale');

  try {
    await setDoc(doc(db, 'tenants', tenantId, 'billingDocuments', docId), stripUndefinedDeep(payload));
    await logAuditEvent({
      tenantId,
      action: `CREATE_${input.docType.toUpperCase()}`,
      entityType: 'billingDocument',
      entityId: docId,
      summary: `Created ${input.docType} ${docNumber} for ${input.customerName} (Total: ${totalAmount}, VAT: ${vatCalc.vatAmount})`,
    });
    return {
      ...(payload as unknown as BillingDocument),
      id: docId,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function convertProformaToInvoice(
  tenantId: string,
  proforma: BillingDocument,
  dueDate?: string
): Promise<BillingDocument> {
  if (proforma.docType !== 'proforma') {
    throw new Error('Only Proforma Invoices can be converted to Invoices.');
  }
  // Safeguard: recalculate from pre-VAT subtotal & discount so VAT is NEVER applied twice
  const vatCheck = carryForwardVatWithoutDuplication({
    subtotal: proforma.subtotal,
    discount: proforma.discount,
    vatMode: proforma.vatMode,
    vatRate: proforma.vatRate,
  });

  const invoice = await createBillingDocument(tenantId, {
    docType: 'invoice',
    linkedProformaId: proforma.id,
    customerId: proforma.customerId,
    customerName: proforma.customerName,
    customerPhone: proforma.customerPhone,
    customerAddress: proforma.customerAddress,
    items: proforma.items,
    discount: proforma.discount,
    vatMode: vatCheck.vatMode,
    vatRate: vatCheck.vatRate,
    amountPaid: 0,
    status: 'issued',
    issueDate: todayIsoDate(),
    dueDate: dueDate || new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
    validUntil: '',
    paymentInstructions: proforma.paymentInstructions,
    payments: [],
    notes: proforma.notes
      ? `${proforma.notes} (Converted from ${proforma.docNumber})`
      : `Converted from Proforma ${proforma.docNumber}`,
  });

  await updateDoc(doc(db, 'tenants', tenantId, 'billingDocuments', proforma.id), {
    linkedInvoiceId: invoice.id,
    updatedAt: serverTimestamp(),
  });
  return invoice;
}

export async function recordBillingDocumentPayment(
  tenantId: string,
  invoice: BillingDocument,
  payment: { amount: number; method: PaymentMethod; reference: string; paidDate: string }
): Promise<{ amountPaid: number; balanceDue: number; status: BillingDocStatus }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (invoice.docType !== 'invoice') {
    throw new Error('Payments can only be recorded against Invoices (not Proforma Quotes).');
  }
  const amt = Math.min(invoice.balanceDue, clampNonNeg(payment.amount));
  if (amt <= 0) throw new Error('Payment amount must be greater than 0 and not exceed balance due.');

  const recordedBy = clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX);
  const paymentPurpose: PaymentPurpose = amt < invoice.balanceDue ? 'partial_payment' : 'current_sale';
  const nextPayments: BillingDocumentPayment[] = [
    ...(invoice.payments || []),
    {
      amount: amt,
      method: payment.method,
      reference: clampStr(payment.reference || invoice.docNumber, 80),
      paidDate: clampStr(payment.paidDate || todayIsoDate(), 32),
      recordedBy,
      purpose: paymentPurpose,
    },
  ].slice(-FIELD_LIMITS.MAX_PAYMENTS);

  const nextPaid = clampNonNeg(invoice.amountPaid + amt);
  const nextBal = clampNonNeg(invoice.totalAmount - nextPaid);
  const nextStatus: BillingDocStatus = nextBal <= 0 ? 'paid' : nextPaid > 0 ? 'partially_paid' : invoice.status;

  const path = `tenants/${tenantId}/billingDocuments/${invoice.id}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'billingDocuments', invoice.id), {
      payments: nextPayments,
      amountPaid: nextPaid,
      balanceDue: nextBal,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'RECORD_INVOICE_PAYMENT',
      entityType: 'billingDocument',
      entityId: invoice.id,
      summary: `Recorded ${amt} payment on Invoice ${invoice.docNumber} (Balance: ${nextBal})`,
    });
    return { amountPaid: nextPaid, balanceDue: nextBal, status: nextStatus };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function generateReceiptFromInvoice(
  tenantId: string,
  invoice: BillingDocument
): Promise<BillingDocument> {
  if (invoice.docType !== 'invoice') {
    throw new Error('Final receipts can only be generated from an Invoice.');
  }
  if (invoice.amountPaid <= 0) {
    throw new Error('Record at least one payment on this invoice before issuing a Final Receipt.');
  }
  const vatCheck = carryForwardVatWithoutDuplication({
    subtotal: invoice.subtotal,
    discount: invoice.discount,
    vatMode: invoice.vatMode,
    vatRate: invoice.vatRate,
  });

  return createBillingDocument(tenantId, {
    docType: 'receipt',
    linkedInvoiceId: invoice.id,
    linkedProformaId: invoice.linkedProformaId,
    customerId: invoice.customerId,
    customerName: invoice.customerName,
    customerPhone: invoice.customerPhone,
    customerAddress: invoice.customerAddress,
    items: invoice.items,
    discount: invoice.discount,
    vatMode: vatCheck.vatMode,
    vatRate: vatCheck.vatRate,
    amountPaid: invoice.amountPaid,
    status: invoice.balanceDue <= 0 ? 'paid' : 'partially_paid',
    issueDate: todayIsoDate(),
    dueDate: invoice.dueDate,
    validUntil: '',
    paymentInstructions: invoice.paymentInstructions,
    payments: invoice.payments,
    notes: `Final receipt for Invoice ${invoice.docNumber}${invoice.balanceDue > 0 ? ` (Remaining balance: ${invoice.balanceDue})` : ' (Paid in full)'}`,
  });
}

export async function updateBillingDocumentStatus(
  tenantId: string,
  docId: string,
  status: BillingDocStatus
): Promise<void> {
  const path = `tenants/${tenantId}/billingDocuments/${docId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'billingDocuments', docId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteBillingDocument(tenantId: string, docId: string): Promise<void> {
  const path = `tenants/${tenantId}/billingDocuments/${docId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'billingDocuments', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// PAID ANIMATED LOGIN PAGE ADVERTISEMENTS
// =========================================================

export async function listLoginAds(adminMode = false): Promise<LoginAd[]> {
  const path = 'loginAds';
  try {
    const q = adminMode
      ? query(collection(db, 'loginAds'), limit(100))
      : query(
          collection(db, 'loginAds'),
          where('isActive', '==', true),
          where('paymentStatus', '==', 'paid'),
          where('approvalStatus', '==', 'approved'),
          limit(30)
        );
    const snap = await getDocs(q);
    const all = mapDocs<LoginAd>(snap);
    if (adminMode) {
      return all.sort((a, b) => b.priority - a.priority);
    }
    const today = todayIsoDate();
    return all
      .filter((ad) => ad.startDate <= today && ad.expiryDate >= today)
      .sort((a, b) => b.priority - a.priority);
  } catch (err) {
    if (!adminMode) return [];
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createLoginAd(input: Omit<LoginAd, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const adId = generateSafeId('ad');
  const path = `loginAds/${adId}`;
  const validStyles = ['fade', 'slide', 'zoom', 'ken_burns', 'slide_fade', 'pulse_glow'];
  const animStyle = validStyles.includes(input.animationStyle) ? input.animationStyle : 'ken_burns';
  try {
    await setDoc(doc(db, 'loginAds', adId), {
      advertiserName: clampStr(input.advertiserName, 120),
      campaignTitle: clampStr(input.campaignTitle, 140),
      tagline: clampStr(input.tagline || '', 300),
      mediaType: input.mediaType === 'video' ? 'video' : 'image',
      mediaUrl: clampStr(input.mediaUrl, 450000),
      animationStyle: animStyle,
      ctaText: clampStr(input.ctaText || 'Learn More', 60),
      ctaUrl: clampStr(input.ctaUrl || '', 300),
      paymentAmount: clampNonNeg(input.paymentAmount),
      currency: clampStr(input.currency || 'TZS', 10),
      paymentStatus: input.paymentStatus,
      approvalStatus: input.approvalStatus,
      isActive: Boolean(input.isActive),
      priority: Math.max(0, Math.min(1000, Math.round(Number(input.priority) || 10))),
      startDate: clampStr(input.startDate, 32),
      expiryDate: clampStr(input.expiryDate, 32),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId: 'platform',
      action: 'CREATE_LOGIN_AD',
      entityType: 'loginAd',
      entityId: adId,
      summary: `Created paid login advertisement "${input.campaignTitle}" for ${input.advertiserName}`,
    });
    return adId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateLoginAd(
  adId: string,
  updates: Partial<Omit<LoginAd, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const path = `loginAds/${adId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.advertiserName !== undefined) clean.advertiserName = clampStr(updates.advertiserName, 120);
  if (updates.campaignTitle !== undefined) clean.campaignTitle = clampStr(updates.campaignTitle, 140);
  if (updates.tagline !== undefined) clean.tagline = clampStr(updates.tagline, 300);
  if (updates.mediaType !== undefined) clean.mediaType = updates.mediaType === 'video' ? 'video' : 'image';
  if (updates.mediaUrl !== undefined) clean.mediaUrl = clampStr(updates.mediaUrl, 450000);
  if (updates.animationStyle !== undefined) clean.animationStyle = updates.animationStyle;
  if (updates.ctaText !== undefined) clean.ctaText = clampStr(updates.ctaText, 60);
  if (updates.ctaUrl !== undefined) clean.ctaUrl = clampStr(updates.ctaUrl, 300);
  if (updates.paymentAmount !== undefined) clean.paymentAmount = clampNonNeg(updates.paymentAmount);
  if (updates.currency !== undefined) clean.currency = clampStr(updates.currency || 'TZS', 10);
  if (updates.paymentStatus !== undefined) clean.paymentStatus = updates.paymentStatus;
  if (updates.approvalStatus !== undefined) clean.approvalStatus = updates.approvalStatus;
  if (updates.isActive !== undefined) clean.isActive = Boolean(updates.isActive);
  if (updates.priority !== undefined) clean.priority = Math.max(0, Math.min(1000, Math.round(Number(updates.priority) || 10)));
  if (updates.startDate !== undefined) clean.startDate = clampStr(updates.startDate, 32);
  if (updates.expiryDate !== undefined) clean.expiryDate = clampStr(updates.expiryDate, 32);
  try {
    await updateDoc(doc(db, 'loginAds', adId), clean);
    await logAuditEvent({
      tenantId: 'platform',
      action: 'UPDATE_LOGIN_AD',
      entityType: 'loginAd',
      entityId: adId,
      summary: `Updated paid login advertisement (${adId})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteLoginAd(adId: string): Promise<void> {
  const path = `loginAds/${adId}`;
  try {
    await deleteDoc(doc(db, 'loginAds', adId));
    await logAuditEvent({
      tenantId: 'platform',
      action: 'DELETE_LOGIN_AD',
      entityType: 'loginAd',
      entityId: adId,
      summary: `Deleted paid login advertisement (${adId})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================
// SUPER ADMIN ALL-AUTHORITY SUPPORT ACCESS SESSIONS
// =========================================================

export async function listSupportAccessLogs(maxRows = 100): Promise<SupportAccessLog[]> {
  const path = 'supportAccessLogs';
  try {
    const q = query(collection(db, 'supportAccessLogs'), orderBy('startedAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<SupportAccessLog>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function startSupportAccessSession(params: {
  tenant: Tenant;
  reason: string;
  restrictedInvestigation: boolean;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const reason = params.reason.trim();
  if (reason.length < 5) throw new Error('A clear support access reason (at least 5 characters) is mandatory.');

  // Verified server-side Super Admin support session:
  // - Confirms Super Admin role on the server
  // - Suppresses shop-owner login notifications / alerts (ownerNotified = false, NO platformNotifications write)
  // - Records full Super Admin audit entry in supportAccessLogs and central auditLogs
  try {
    const idToken = await user.getIdToken();
    const res = await safeFetchJson<{
      success?: boolean;
      sessionId?: string;
      error?: string;
    }>('/api/admin/support-access/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        tenantId: params.tenant.id,
        reason: clampStr(reason, 400),
        restrictedInvestigation: Boolean(params.restrictedInvestigation),
      }),
    });
    if (res.ok && res.data?.success && res.data.sessionId) {
      setActiveSupportSessionTracker({ sessionId: res.data.sessionId, tenantId: params.tenant.id });
      return res.data.sessionId;
    }
    if (res.status === 401 || res.status === 403 || res.status === 400) {
      throw new Error(res.error || 'Only verified Platform Super Admins can start support access sessions.');
    }
  } catch (apiErr) {
    if (apiErr instanceof Error && /Super Admin|reason|required|Forbidden|Authentication/i.test(apiErr.message)) {
      throw apiErr;
    }
  }

  // Direct Firestore fallback (strictly protected by isAdmin() rules; STILL suppresses owner login notifications)
  const sessionId = generateSafeId('sup');
  const path = `supportAccessLogs/${sessionId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'supportAccessLogs', sessionId), {
      superAdminUid: user.uid,
      superAdminEmail: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
      superAdminName: clampStr(user.displayName || user.email || 'Super Admin', FIELD_LIMITS.NAME_MAX),
      tenantId: params.tenant.id,
      tenantName: clampStr(params.tenant.name, FIELD_LIMITS.NAME_MAX),
      reason: clampStr(reason, 400),
      restrictedInvestigation: Boolean(params.restrictedInvestigation),
      ownerNotified: false,
      authMechanism: 'verified_super_admin_session',
      startedAt: serverTimestamp(),
      actionsSummary: 'Authorized Super Admin support session started',
      actionsPerformed: [
        clampStr(`[${new Date().toISOString()}] Opened ${params.tenant.name} workspace via authorized Super Admin support session`, 220),
      ],
      actionCount: 1,
    });

    await batch.commit();
    setActiveSupportSessionTracker({ sessionId, tenantId: params.tenant.id });
    await logAuditEvent({
      tenantId: params.tenant.id,
      action: 'SUPER_ADMIN_SUPPORT_ENTER',
      entityType: 'supportAccess',
      entityId: sessionId,
      summary: `Authorized Super Admin entered ${params.tenant.name} workspace (owner login alert suppressed): ${reason}`,
    });
    return sessionId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function endSupportAccessSession(sessionId: string, actionsSummary?: string): Promise<void> {
  const user = auth.currentUser;
  setActiveSupportSessionTracker(null);
  if (user) {
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ success?: boolean }>('/api/admin/support-access/end', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          sessionId,
          actionsSummary: clampStr(actionsSummary || 'Support session closed cleanly by Super Admin.', 600),
        }),
      });
      if (res.ok && res.data?.success) {
        return;
      }
    } catch {
      // Fall through to direct Firestore update
    }
  }
  const path = `supportAccessLogs/${sessionId}`;
  try {
    await updateDoc(doc(db, 'supportAccessLogs', sessionId), {
      endedAt: serverTimestamp(),
      actionsSummary: clampStr(actionsSummary || 'Support session closed cleanly by Super Admin.', 600),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function writeAuditLog(
  tenantId: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string
): Promise<void> {
  await logAuditEvent({ tenantId, action, entityType, entityId, summary });
}

// =========================================================================
// PHONE-TO-EMAIL LOGIN INDEX (Email OR Mobile Phone Number Authentication)
// =========================================================================

export async function checkPhoneAvailability(
  rawPhone: string,
  excludeUid?: string
): Promise<{ available: boolean; normalizedPhone: string | null }> {
  const normalizedPhone = normalizeLoginPhone(rawPhone);
  if (!normalizedPhone) {
    return { available: false, normalizedPhone: null };
  }
  try {
    const snap = await getDoc(doc(db, 'phoneLoginIndex', normalizedPhone));
    if (!snap.exists()) return { available: true, normalizedPhone };
    const data = snap.data() as { uid?: string };
    if (excludeUid && data.uid === excludeUid) {
      return { available: true, normalizedPhone };
    }
    return { available: false, normalizedPhone };
  } catch {
    return { available: true, normalizedPhone };
  }
}

export async function syncPhoneLoginIndex(
  uid: string,
  email: string,
  rawPhone: string,
  previousRawPhone?: string
): Promise<string | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (!uid || !cleanEmail) return null;
  const newKey = normalizeLoginPhone(rawPhone);
  const oldKey = previousRawPhone ? normalizeLoginPhone(previousRawPhone) : null;

  if (oldKey && oldKey !== newKey) {
    try {
      const oldSnap = await getDoc(doc(db, 'phoneLoginIndex', oldKey));
      if (oldSnap.exists() && String(oldSnap.data()?.uid || '') === uid) {
        await deleteDoc(doc(db, 'phoneLoginIndex', oldKey));
      }
    } catch {
      // Non-fatal cleanup
    }
  }

  if (!newKey) return null;

  try {
    const existingSnap = await getDoc(doc(db, 'phoneLoginIndex', newKey));
    if (existingSnap.exists()) {
      const existingUid = String(existingSnap.data()?.uid || '');
      if (existingUid && existingUid !== uid) {
        throw new Error('This mobile phone number is already registered to another account.');
      }
    }
    await setDoc(doc(db, 'phoneLoginIndex', newKey), {
      phoneKey: newKey,
      uid,
      email: cleanEmail,
      updatedAt: serverTimestamp(),
    });
    return newKey;
  } catch (err) {
    if (err instanceof Error && err.message.includes('already registered')) {
      throw err;
    }
    return null;
  }
}

export async function resolveLoginIdentifierToEmail(
  rawIdentifier: string
): Promise<{ email: string; type: 'email' | 'phone'; maskedEmail: string; phoneKey?: string }> {
  const detected = detectLoginIdentifier(rawIdentifier);
  if (detected.type === 'invalid') {
    throw new Error(
      'Please enter a valid email address or mobile phone number (e.g., 0712 345 678 or +255712345678).'
    );
  }
  if (detected.type === 'email') {
    return {
      email: detected.normalized,
      type: 'email',
      maskedEmail: maskEmailAddress(detected.normalized),
    };
  }

  // Prefer rate-limited server endpoint first, with direct Firestore exact-key fallback
  const res = await safeFetchJson<{
    success?: boolean;
    email?: string;
    maskedEmail?: string;
    phoneKey?: string;
    errorCode?: string;
    error?: string;
  }>('/api/auth/resolve-login-identifier', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: rawIdentifier.trim() }),
  });

  if (res.ok && res.data?.success && res.data.email) {
    return {
      email: res.data.email.trim().toLowerCase(),
      type: 'phone',
      phoneKey: res.data.phoneKey || detected.normalized,
      maskedEmail: res.data.maskedEmail || maskEmailAddress(res.data.email),
    };
  }

  if (res.status === 404 || res.data?.errorCode === 'PHONE_NOT_LINKED') {
    throw new Error(
      res.data?.error ||
        'No account found for that mobile phone number. If you created your account earlier with email, sign in once with your email to link your phone number automatically.'
    );
  }

  if (res.status === 429) {
    throw new Error(res.data?.error || 'Too many attempts. Please wait a minute and try again.');
  }

  // Direct exact-key fallback if /api route is unreachable
  const phoneKey = detected.normalized;
  const snap = await getDoc(doc(db, 'phoneLoginIndex', phoneKey));
  if (!snap.exists()) {
    throw new Error(
      'No account found for that mobile phone number. If you created your account earlier with email, sign in once with your email to link your phone number automatically.'
    );
  }
  const email = String(snap.data()?.email || '').trim().toLowerCase();
  if (!email) {
    throw new Error('This phone number is not linked to a valid login email yet.');
  }
  return {
    email,
    type: 'phone',
    phoneKey,
    maskedEmail: maskEmailAddress(email),
  };
}

// =========================================================================
// SHOP OWNERSHIP TRANSFER REQUESTS & INVITATIONS (Options 1, 2 & 3)
// =========================================================================

export async function listMyOwnershipTransferRequests(uid: string): Promise<OwnershipTransferRequest[]> {
  if (!uid) return [];
  try {
    const q = query(
      collection(db, 'ownershipTransferRequests'),
      where('requestedByUid', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    const rows = mapDocs<OwnershipTransferRequest>(snap);
    return rows.sort((a, b) => {
      const aMs = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0;
      const bMs = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0;
      return bMs - aMs;
    });
  } catch {
    return [];
  }
}

export async function listMyOwnershipInvitations(email: string): Promise<OwnershipTransferRequest[]> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return [];
  try {
    const q = query(
      collection(db, 'ownershipTransferRequests'),
      where('status', '==', 'invited'),
      where('inviteeEmail', '==', cleanEmail),
      limit(20)
    );
    const snap = await getDocs(q);
    return mapDocs<OwnershipTransferRequest>(snap);
  } catch {
    return [];
  }
}

export async function listAllOwnershipTransferRequestsAdmin(): Promise<OwnershipTransferRequest[]> {
  try {
    const q = query(
      collection(db, 'ownershipTransferRequests'),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return mapDocs<OwnershipTransferRequest>(snap);
  } catch {
    return [];
  }
}

export async function submitOwnershipTransferRequest(params: {
  shopName: string;
  fullName: string;
  contactPhone: string;
  currentOwnerInfo?: string;
  reason?: string;
  supportingInfo?: string;
  notes?: string;
}): Promise<{ requestId: string; status: 'pending'; message: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in before submitting an ownership transfer request.');
  if (!user.emailVerified || !user.email) {
    throw new Error('Please verify your email address before submitting an ownership transfer request.');
  }
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<{
    success?: boolean;
    requestId?: string;
    status?: 'pending';
    message?: string;
    error?: string;
  }>('/api/ownership-transfers/request', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      shopName: params.shopName.trim(),
      fullName: params.fullName.trim(),
      contactPhone: params.contactPhone.trim(),
      currentOwnerInfo: (params.currentOwnerInfo || '').trim(),
      reason: (params.reason || '').trim(),
      supportingInfo: (params.supportingInfo || '').trim(),
      notes: (params.notes || '').trim(),
    }),
  });
  if (res.ok && res.data?.success && res.data.requestId) {
    return {
      requestId: res.data.requestId,
      status: 'pending',
      message:
        res.data.message ||
        'Your ownership transfer request has been submitted successfully. Your account will receive Shop Owner access after System Admin approval.',
    };
  }

  // Fallback to direct atomic Firestore write if /api route is unreachable
  if (shouldFallbackToFirestoreTransaction(res.errorCode, res.status)) {
    const shopName = clampStr(params.shopName.trim(), 120);
    const fullName = clampStr(params.fullName.trim(), 120);
    const contactPhone = clampStr(params.contactPhone.trim(), 40);
    const normalizedShopName = normalizeTransferShopNameKey(shopName);
    if (shopName.length < 2 || !normalizedShopName) {
      throw new Error('Please enter a valid existing shop name.');
    }
    const lockRef = doc(db, 'ownershipTransferLocks', normalizedShopName);
    const lockSnap = await getDoc(lockRef);
    if (lockSnap.exists() && String(lockSnap.data()?.status || '') === 'pending') {
      throw new Error('A pending ownership transfer request or invitation already exists for this shop.');
    }
    const requestId = generateSafeId('otr');
    const auditId = generateSafeId('aud_otr');
    const batch = writeBatch(db);
    const payload: Record<string, unknown> = {
      transferMethod: 'owner_request',
      requestedShopName: shopName,
      normalizedShopName,
      requestedByUid: user.uid,
      requestedByEmail: user.email,
      requestedByEmailVerified: true,
      requestedFullName: fullName,
      contactPhone,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.currentOwnerInfo?.trim()) payload.currentOwnerInfo = clampStr(params.currentOwnerInfo.trim(), 200);
    if (params.reason?.trim()) payload.reason = clampStr(params.reason.trim(), 500);
    if (params.supportingInfo?.trim()) payload.supportingInfo = clampStr(params.supportingInfo.trim(), 500);
    if (params.notes?.trim()) payload.notes = clampStr(params.notes.trim(), 500);

    batch.set(doc(db, 'ownershipTransferRequests', requestId), payload);
    batch.set(lockRef, {
      normalizedShopName,
      requestId,
      requestedByUid: user.uid,
      status: 'pending',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'auditLogs', auditId), {
      tenantId: '',
      actorUid: user.uid,
      actorEmail: clampStr(user.email, 200),
      actorName: fullName,
      action: 'REQUEST_SHOP_OWNERSHIP_TRANSFER',
      entityType: 'ownershipTransfer',
      entityId: requestId,
      summary: clampStr(`Option 3 ownership transfer requested for "${shopName}" by ${fullName} (${user.email})`, 400),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      requestId,
      status: 'pending',
      message:
        'Your ownership transfer request has been submitted successfully. Your account will receive Shop Owner access after System Admin approval.',
    };
  }

  throw new Error(res.data?.error || res.error || 'Could not submit ownership transfer request.');
}

// Option 2 (Step 1): System Admin creates an invitation code for a specific shop
export async function createOwnershipTransferInvitationAdmin(params: {
  tenantId: string;
  inviteeIdentifier: string;
  notes?: string;
}): Promise<{
  requestId: string;
  inviteCode: string;
  tenantId: string;
  tenantName: string;
  inviteeEmail: string;
  inviteePhone: string;
  message: string;
}> {
  const session = await verifySystemAdminSession('creating a shop ownership transfer invitation');
  const { signal, cleanup } = createTimeoutAbortController(20_000);
  let res;
  try {
    res = await safeFetchJson<{
      success?: boolean;
      requestId?: string;
      inviteCode?: string;
      tenantId?: string;
      tenantName?: string;
      inviteeEmail?: string;
      inviteePhone?: string;
      message?: string;
      error?: string;
    }>('/api/admin/ownership-transfers/invite', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.idToken}`,
      },
      body: JSON.stringify({
        tenantId: params.tenantId.trim(),
        inviteeIdentifier: params.inviteeIdentifier.trim(),
        notes: (params.notes || '').trim(),
      }),
      signal,
    });
  } finally {
    cleanup();
  }

  if (res.ok && res.data?.success && res.data.inviteCode) {
    return {
      requestId: res.data.requestId || '',
      inviteCode: res.data.inviteCode,
      tenantId: res.data.tenantId || params.tenantId,
      tenantName: res.data.tenantName || '',
      inviteeEmail: res.data.inviteeEmail || '',
      inviteePhone: res.data.inviteePhone || '',
      message: res.data.message || `Invitation ${res.data.inviteCode} created.`,
    };
  }

  if (shouldFallbackToFirestoreTransaction(res.errorCode, res.status)) {
    const cleanTenantId = params.tenantId.trim();
    const tenantSnap = await getDoc(doc(db, 'tenants', cleanTenantId));
    if (!tenantSnap.exists()) throw new Error(`Shop (${cleanTenantId}) not found.`);
    const tenantData = tenantSnap.data() as Record<string, unknown>;
    const tenantName = clampStr(String(tenantData.name || cleanTenantId), 120);
    const normalizedShopName = normalizeTransferShopNameKey(tenantName) || cleanTenantId;

    const detected = detectLoginIdentifier(params.inviteeIdentifier);
    if (detected.type === 'invalid') {
      throw new Error('Please enter a valid recipient email address or mobile phone number.');
    }
    let inviteeEmail = detected.type === 'email' ? detected.normalized : '';
    const inviteePhone = detected.type === 'phone' ? detected.normalized : '';
    if (!inviteeEmail && inviteePhone) {
      const pSnap = await getDoc(doc(db, 'phoneLoginIndex', inviteePhone));
      if (pSnap.exists() && typeof pSnap.data()?.email === 'string') {
        inviteeEmail = String(pSnap.data()?.email).trim().toLowerCase();
      }
    }

    const lockRef = doc(db, 'ownershipTransferLocks', normalizedShopName);
    const lockSnap = await getDoc(lockRef);
    if (lockSnap.exists() && String(lockSnap.data()?.status || '') === 'pending') {
      throw new Error(`An active ownership transfer already exists for "${tenantName}".`);
    }

    const codeSuffix = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, 'X');
    const inviteCode = `OWN-${codeSuffix}`;
    const requestId = `inv_own_${codeSuffix.toLowerCase()}`;
    const auditId = generateSafeId('aud_oti');

    const batch = writeBatch(db);
    const payload: Record<string, unknown> = {
      transferMethod: 'invitation',
      inviteCode,
      inviteeEmail,
      inviteePhone,
      initiatedByUid: session.callerUid,
      initiatedByEmail: session.callerEmail,
      requestedShopName: tenantName,
      normalizedShopName,
      matchedTenantId: cleanTenantId,
      matchedTenantName: tenantName,
      previousOwnerUid: clampStr(String(tenantData.ownerId || ''), 128),
      previousOwnerEmail: clampStr(String(tenantData.ownerEmail || ''), 200),
      previousOwnerName: clampStr(String(tenantData.ownerName || ''), 120),
      requestedByUid: '',
      requestedByEmail: '',
      requestedByEmailVerified: false,
      requestedFullName: '',
      contactPhone: '',
      status: 'invited',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.notes?.trim()) payload.notes = clampStr(params.notes.trim(), 500);

    batch.set(doc(db, 'ownershipTransferRequests', requestId), payload);
    batch.set(lockRef, {
      normalizedShopName,
      requestId,
      requestedByUid: session.callerUid,
      status: 'pending',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'auditLogs', auditId), {
      tenantId: cleanTenantId,
      actorUid: session.callerUid,
      actorEmail: session.callerEmail,
      actorName: session.callerEmail,
      action: 'INVITE_SHOP_OWNERSHIP_TRANSFER',
      entityType: 'ownershipTransfer',
      entityId: requestId,
      summary: clampStr(
        `Option 2 ownership invitation (${inviteCode}) created for "${tenantName}" targeting ${inviteeEmail || inviteePhone}`,
        400
      ),
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    return {
      requestId,
      inviteCode,
      tenantId: cleanTenantId,
      tenantName,
      inviteeEmail,
      inviteePhone,
      message: `Invitation ${inviteCode} created for "${tenantName}".`,
    };
  }

  throw new Error(res.data?.error || res.error || 'Could not create ownership transfer invitation.');
}

// Option 2 (Step 2): Recipient accepts invitation (still awaits System Admin Final Approval!)
export async function acceptOwnershipTransferInvitation(params: {
  inviteCode?: string;
  requestId?: string;
  fullName?: string;
  contactPhone: string;
}): Promise<{ requestId: string; shopName: string; message: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to accept this invitation.');
  if (!user.emailVerified || !user.email) {
    throw new Error('Please verify your email address before accepting a shop ownership invitation.');
  }
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<{
    success?: boolean;
    requestId?: string;
    shopName?: string;
    message?: string;
    error?: string;
  }>('/api/ownership-transfers/accept-invitation', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      inviteCode: (params.inviteCode || '').trim().toUpperCase(),
      requestId: (params.requestId || '').trim(),
      fullName: (params.fullName || user.displayName || '').trim(),
      contactPhone: params.contactPhone.trim(),
    }),
  });

  if (res.ok && res.data?.success) {
    return {
      requestId: res.data.requestId || params.requestId || '',
      shopName: res.data.shopName || '',
      message:
        res.data.message ||
        'Invitation accepted. Awaiting System Admin final approval to activate Shop Owner access.',
    };
  }

  if (shouldFallbackToFirestoreTransaction(res.errorCode, res.status)) {
    let requestId = (params.requestId || '').trim();
    if (!requestId && params.inviteCode) {
      const cleanHex = params.inviteCode.trim().toUpperCase().replace(/^OWN-?/i, '').replace(/[^A-Z0-9]/g, '').toLowerCase();
      requestId = `inv_own_${cleanHex}`;
    }
    if (!requestId || !OWNERSHIP_VALID_ID_REGEX.test(requestId)) {
      throw new Error('Please enter a valid invitation code (e.g., OWN-A1B2C3).');
    }
    const reqRef = doc(db, 'ownershipTransferRequests', requestId);
    const snap = await getDoc(reqRef);
    if (!snap.exists()) {
      throw new Error('Invitation not found or your email does not match the invited recipient.');
    }
    const data = snap.data() as Record<string, unknown>;
    if (String(data.status || '') !== 'invited') {
      throw new Error(`This invitation is no longer open (status: ${String(data.status)}).`);
    }
    const fullName = clampStr((params.fullName || user.displayName || user.email).trim(), 120);
    const contactPhone = clampStr(params.contactPhone.trim(), 40);
    if (contactPhone.length < 5) {
      throw new Error('Please enter your mobile phone number.');
    }
    await updateDoc(reqRef, {
      requestedByUid: user.uid,
      requestedByEmail: user.email,
      requestedByEmailVerified: true,
      requestedFullName: fullName,
      contactPhone,
      acceptedAtIso: new Date().toISOString(),
      status: 'accepted_by_recipient',
      updatedAt: serverTimestamp(),
    });
    return {
      requestId,
      shopName: String(data.requestedShopName || ''),
      message: `You accepted the invitation for "${String(data.requestedShopName || '')}". Awaiting System Admin final approval.`,
    };
  }

  throw new Error(res.data?.error || res.error || 'Could not accept ownership invitation.');
}

export async function cancelOwnershipTransferRequest(requestId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<{ success?: boolean; error?: string }>(
    `/api/ownership-transfers/${encodeURIComponent(requestId)}/cancel`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({}),
    }
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || res.data?.error || 'Could not cancel ownership transfer request.');
  }
}

const OWNERSHIP_VALID_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

function createTimeoutAbortController(timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => globalThis.clearTimeout(timer),
  };
}

function shouldFallbackToFirestoreTransaction(errorCode?: string, status?: number): boolean {
  return (
    status === 404 ||
    errorCode === 'API_ENDPOINT_NOT_FOUND' ||
    errorCode === 'NON_JSON_HTML_RESPONSE' ||
    errorCode === 'MALFORMED_JSON_RESPONSE' ||
    errorCode === 'NETWORK_ERROR'
  );
}

function normalizeTransferShopNameKey(rawName: string): string {
  return rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
}

interface VerifiedSystemAdminSession {
  callerUid: string;
  callerEmail: string;
  idToken: string;
  matchedBy: 'admins_collection' | 'users_super_admin_role';
}

/**
 * Strictly verifies the authenticated Firebase user's UID, verified email state, and
 * database-backed System Admin status (/admins/{uid} or /users/{uid}.role === 'super_admin')
 * before any ownership transfer. Synchronized with `isAdmin()` in `firestore.rules`.
 */
async function verifySystemAdminSession(actionLabel: string): Promise<VerifiedSystemAdminSession> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error(`Authentication required. Please sign in as System Admin before ${actionLabel}.`);
  }
  try {
    await user.reload();
  } catch {
    // Continue with current user object if reload fails transiently
  }
  const freshUser = auth.currentUser || user;
  const callerUid = (freshUser.uid || '').trim();
  const callerEmail = (freshUser.email || '').trim().toLowerCase();

  let idToken = '';
  try {
    idToken = await freshUser.getIdToken(true);
  } catch {
    idToken = await freshUser.getIdToken();
  }

  if (!OWNERSHIP_VALID_ID_REGEX.test(callerUid)) {
    throw new Error(
      `Authorization failed before ${actionLabel}: authenticated Firebase UID is invalid.`
    );
  }

  if (!freshUser.emailVerified) {
    throw new Error(
      `Authorization failed before ${actionLabel}: signed-in account ${callerEmail || callerUid} (UID: ${callerUid}) has emailVerified=false. Please verify your email address, then sign out and sign in again.`
    );
  }

  const [adminSnap, userSnap] = await Promise.all([
    getDoc(doc(db, 'admins', callerUid)).catch(() => null),
    getDoc(doc(db, 'users', callerUid)).catch(() => null),
  ]);

  const matchedBy: 'admins_collection' | 'users_super_admin_role' | null = adminSnap?.exists()
    ? 'admins_collection'
    : userSnap?.exists() && String(userSnap.data()?.role || '') === 'super_admin'
      ? 'users_super_admin_role'
      : null;

  if (!matchedBy) {
    throw new Error(
      `Only an authorized System Admin account with a verified email can perform ${actionLabel}. Current signed-in account: ${callerEmail || 'unknown'} (UID: ${callerUid}).`
    );
  }

  return {
    callerUid,
    callerEmail,
    idToken,
    matchedBy,
  };
}

function formatAdminFirestoreError(
  err: unknown,
  session: VerifiedSystemAdminSession,
  actionLabel: string
): Error {
  const code = String((err as { code?: string })?.code || '');
  const rawMsg = err instanceof Error ? err.message : String(err || 'Unknown error');
  if (code === 'permission-denied' || rawMsg.toLowerCase().includes('missing or insufficient permissions')) {
    return new Error(
      `Firestore denied ${actionLabel} (${code || 'permission-denied'}). Authenticated as ${session.callerEmail || session.callerUid} (UID: ${session.callerUid}, matched via ${session.matchedBy}). Details: ${rawMsg}`
    );
  }
  return err instanceof Error ? err : new Error(rawMsg);
}

async function approveOwnershipTransferViaTransaction(
  requestId: string,
  tenantId: string
): Promise<{
  tenantId: string;
  tenantName: string;
  newOwnerUid: string;
  newOwnerEmail: string;
  previousOwnerUid: string;
  previousOwnerPreservedAsAdmin: boolean;
  transferredAtIso: string;
}> {
  if (!OWNERSHIP_VALID_ID_REGEX.test(requestId) || !OWNERSHIP_VALID_ID_REGEX.test(tenantId)) {
    throw new Error('Invalid transfer request ID or shop ID.');
  }
  const session = await verifySystemAdminSession('approving shop ownership transfers');
  const { callerUid, callerEmail } = session;

  // Pre-read tenant & pending requests outside transaction for conflict check and other-owned-shops lookup
  const preTenantSnap = await getDoc(doc(db, 'tenants', tenantId));
  if (!preTenantSnap.exists()) {
    throw new Error(`Target shop (${tenantId}) was not found.`);
  }
  const preTenantData = preTenantSnap.data() as Record<string, unknown>;
  const preTenantName = String(preTenantData.name || 'Shop').trim() || 'Shop';
  const prePreviousOwnerUid = String(preTenantData.ownerId || '').trim();
  const targetNorm = normalizeTransferShopNameKey(preTenantName);

  // Prevent conflicting duplicate pending requests for the same shop
  const pendingSnap = await getDocs(
    query(collection(db, 'ownershipTransferRequests'), where('status', '==', 'pending'), limit(200))
  );
  const conflictingPending = pendingSnap.docs.find((d) => {
    if (d.id === requestId) return false;
    const data = d.data() as Record<string, unknown>;
    return (
      String(data.matchedTenantId || '') === tenantId ||
      String(data.normalizedShopName || '') === targetNorm
    );
  });
  if (conflictingPending) {
    throw new Error(
      `Another pending transfer request (${conflictingPending.id}) exists for "${preTenantName}". Reject or resolve it first.`
    );
  }

  // Find any other shops still owned by the previous owner (so we do not strip their role if they own other shops)
  let otherOwnedTenantIds: string[] = [];
  if (prePreviousOwnerUid && OWNERSHIP_VALID_ID_REGEX.test(prePreviousOwnerUid)) {
    const ownedSnap = await getDocs(
      query(collection(db, 'tenants'), where('ownerId', '==', prePreviousOwnerUid), limit(30))
    );
    otherOwnedTenantIds = ownedSnap.docs
      .map((d) => d.id)
      .filter((id) => id !== tenantId && OWNERSHIP_VALID_ID_REGEX.test(id));
  }

  const nowIso = new Date().toISOString();
  const platformAuditId = generateSafeId('aud_trf');
  const tenantAuditId = generateSafeId('aud_trft');
  const notifId = generateSafeId('ntf_trf');

  return runTransaction(db, async (tx) => {
    // 1. ALL TRANSACTION READS FIRST
    const reqRef = doc(db, 'ownershipTransferRequests', requestId);
    const tenantRef = doc(db, 'tenants', tenantId);

    const [reqSnap, tenantSnap] = await Promise.all([tx.get(reqRef), tx.get(tenantRef)]);

    if (!reqSnap.exists()) {
      throw new Error('Ownership transfer request not found.');
    }
    if (!tenantSnap.exists()) {
      throw new Error(`Target existing shop (${tenantId}) not found.`);
    }

    const reqData = reqSnap.data() as Record<string, unknown>;
    const tenantData = tenantSnap.data() as Record<string, unknown>;

    const curStatus = String(reqData.status || '');
    if (curStatus !== 'pending' && curStatus !== 'accepted_by_recipient') {
      throw new Error(
        `This ownership transfer has already been processed or is awaiting recipient acceptance (status: ${curStatus || 'unknown'}).`
      );
    }

    const newOwnerUid = String(reqData.requestedByUid || '').trim();
    const newOwnerEmail = String(reqData.requestedByEmail || '').trim();
    const newOwnerFullName = String(reqData.requestedFullName || '').trim() || newOwnerEmail || 'Shop Owner';
    const newOwnerPhone = String(reqData.contactPhone || '').trim();

    if (!OWNERSHIP_VALID_ID_REGEX.test(newOwnerUid)) {
      throw new Error('Transfer request has an invalid requesting user UID.');
    }
    if (newOwnerUid === callerUid) {
      throw new Error('Self-approval of ownership transfer requests is strictly prohibited.');
    }
    if (reqData.requestedByEmailVerified !== true) {
      throw new Error('The requesting user email must be verified before ownership can be transferred.');
    }

    const tenantName = String(tenantData.name || reqData.requestedShopName || 'Shop').trim() || 'Shop';
    const previousOwnerUid = String(tenantData.ownerId || '').trim();
    const previousOwnerName = String(tenantData.ownerName || '').trim();

    if (previousOwnerUid === newOwnerUid) {
      throw new Error('This user is already the registered owner of the selected shop.');
    }

    const newOwnerUserRef = doc(db, 'users', newOwnerUid);
    const hasValidPrevOwner =
      Boolean(previousOwnerUid) &&
      previousOwnerUid !== newOwnerUid &&
      OWNERSHIP_VALID_ID_REGEX.test(previousOwnerUid);
    const prevOwnerUserRef = hasValidPrevOwner ? doc(db, 'users', previousOwnerUid) : null;
    const prevOwnerAdminRef = hasValidPrevOwner ? doc(db, 'admins', previousOwnerUid) : null;
    const prevOwnerEmpRef = hasValidPrevOwner
      ? doc(db, 'tenants', tenantId, 'employees', previousOwnerUid)
      : null;

    const reqNormalizedKey = String(reqData.normalizedShopName || '').trim();
    const lockRef =
      reqNormalizedKey && OWNERSHIP_VALID_ID_REGEX.test(reqNormalizedKey)
        ? doc(db, 'ownershipTransferLocks', reqNormalizedKey)
        : null;

    const [newOwnerSnap, prevOwnerSnap, prevOwnerAdminSnap, prevOwnerEmpSnap, lockSnap] =
      await Promise.all([
        tx.get(newOwnerUserRef),
        prevOwnerUserRef ? tx.get(prevOwnerUserRef) : Promise.resolve(null),
        prevOwnerAdminRef ? tx.get(prevOwnerAdminRef) : Promise.resolve(null),
        prevOwnerEmpRef ? tx.get(prevOwnerEmpRef) : Promise.resolve(null),
        lockRef ? tx.get(lockRef) : Promise.resolve(null),
      ]);

    const newOwnerData = newOwnerSnap.exists()
      ? (newOwnerSnap.data() as Record<string, unknown>)
      : null;
    if (newOwnerData) {
      if (
        typeof newOwnerData.email === 'string' &&
        newOwnerData.email.trim() &&
        newOwnerData.email.trim().toLowerCase() !== newOwnerEmail.toLowerCase()
      ) {
        throw new Error('Request email does not match the registered user profile.');
      }
      if (String(newOwnerData.role || '') === 'shop_staff') {
        throw new Error('Staff accounts cannot receive shop ownership via transfer.');
      }
    }

    const prevOwnerData =
      prevOwnerSnap && prevOwnerSnap.exists()
        ? (prevOwnerSnap.data() as Record<string, unknown>)
        : null;
    const prevOwnerEmail = String(prevOwnerData?.email || '').trim();
    const previousOwnerIsAdmin = Boolean(
      String(prevOwnerData?.role || '') === 'super_admin' ||
        (prevOwnerAdminSnap && prevOwnerAdminSnap.exists())
    );

    // 2. ALL ATOMIC TRANSACTION WRITES AFTER READS
    // A. Update ONLY ownerId, ownerName, ownerEmail, updatedAt on existing tenant — ZERO existing shop data touched!
    tx.update(tenantRef, {
      ownerId: newOwnerUid,
      ownerName: clampStr(newOwnerFullName, 120),
      ownerEmail: clampStr(newOwnerEmail.toLowerCase(), 200),
      updatedAt: serverTimestamp(),
    });

    // B. Grant Shop Owner permissions & link existing tenantId to new owner
    const existingNewAuth = Array.isArray(newOwnerData?.authorizedTenantIds)
      ? (newOwnerData.authorizedTenantIds as unknown[]).filter(
          (id): id is string => typeof id === 'string' && OWNERSHIP_VALID_ID_REGEX.test(id)
        )
      : [];
    const newOwnerAuthSet = Array.from(new Set([...existingNewAuth, tenantId])).slice(0, 20);
    const newOwnerRole =
      String(newOwnerData?.role || '') === 'super_admin' ? 'super_admin' : 'shop_owner';
    const resolvedNewDisplayName =
      (typeof newOwnerData?.displayName === 'string' && newOwnerData.displayName.trim()) ||
      newOwnerFullName;
    const resolvedNewPhone =
      (typeof newOwnerData?.phone === 'string' && newOwnerData.phone.trim()) || newOwnerPhone;

    if (newOwnerData) {
      tx.update(newOwnerUserRef, {
        role: newOwnerRole,
        tenantId,
        authorizedTenantIds: newOwnerAuthSet,
        displayName: clampStr(resolvedNewDisplayName, 120),
        phone: clampStr(resolvedNewPhone, 40),
        updatedAt: serverTimestamp(),
      });
    } else {
      tx.set(newOwnerUserRef, {
        uid: newOwnerUid,
        email: clampStr(newOwnerEmail, 200),
        displayName: clampStr(resolvedNewDisplayName, 120),
        phone: clampStr(resolvedNewPhone, 40),
        role: newOwnerRole,
        tenantId,
        authorizedTenantIds: newOwnerAuthSet,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // C. Remove previous owner's Shop Owner access to this shop (preserving super_admin if System Admin)
    if (prevOwnerUserRef && prevOwnerData) {
      const prevAuthRaw = Array.isArray(prevOwnerData.authorizedTenantIds)
        ? (prevOwnerData.authorizedTenantIds as unknown[]).filter(
            (id): id is string =>
              typeof id === 'string' && OWNERSHIP_VALID_ID_REGEX.test(id) && id !== tenantId
          )
        : [];
      const nextPrevAuth = Array.from(new Set([...prevAuthRaw, ...otherOwnedTenantIds])).slice(0, 20);
      const prevCurrentTenant = String(prevOwnerData.tenantId || '');
      const nextPrevTenantId =
        prevCurrentTenant === tenantId ? nextPrevAuth[0] || '' : prevCurrentTenant;

      let nextPrevRole = String(prevOwnerData.role || 'customer');
      if (previousOwnerIsAdmin) {
        nextPrevRole = 'super_admin';
      } else if (otherOwnedTenantIds.length > 0) {
        nextPrevRole = 'shop_owner';
      } else if (nextPrevRole === 'shop_owner') {
        nextPrevRole = 'customer';
      }

      tx.update(prevOwnerUserRef, {
        role: nextPrevRole,
        tenantId: nextPrevTenantId,
        authorizedTenantIds: nextPrevAuth,
        updatedAt: serverTimestamp(),
      });
    }

    // Deactivate any residual employee record for previous owner on this shop
    if (prevOwnerEmpRef && prevOwnerEmpSnap && prevOwnerEmpSnap.exists()) {
      const prevEmpData = prevOwnerEmpSnap.data() as Record<string, unknown>;
      if (prevEmpData.isActive === true) {
        tx.update(prevOwnerEmpRef, {
          isActive: false,
          updatedAt: serverTimestamp(),
        });
      }
    }

    // D. Mark transfer request approved with full audit metadata
    tx.update(reqRef, {
      status: 'approved',
      matchedTenantId: tenantId,
      matchedTenantName: clampStr(tenantName, 120),
      previousOwnerUid: clampStr(previousOwnerUid, 128),
      previousOwnerEmail: clampStr(prevOwnerEmail, 200),
      previousOwnerName: clampStr(
        previousOwnerName || String(prevOwnerData?.displayName || ''),
        120
      ),
      approvedByUid: callerUid,
      approvedByEmail: clampStr(callerEmail, 200),
      reviewedAtIso: nowIso,
      transferredAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });

    // E. Release duplicate-prevention lock if pending
    if (lockRef && lockSnap && lockSnap.exists()) {
      const lockData = lockSnap.data() as Record<string, unknown>;
      if (String(lockData.status || '') === 'pending') {
        tx.set(lockRef, {
          normalizedShopName: reqNormalizedKey,
          requestId: String(lockData.requestId || requestId),
          requestedByUid: String(lockData.requestedByUid || newOwnerUid),
          status: 'closed',
          updatedAt: serverTimestamp(),
        });
      }
    }

    // F. Immutable Platform & Tenant Audit Logs
    const auditSummary = clampStr(
      `Transferred ownership of "${tenantName}" from ${prevOwnerEmail || previousOwnerUid || 'previous_owner'} to ${newOwnerEmail} (Request ${requestId})`,
      400
    );
    const auditPayload = {
      tenantId,
      actorUid: callerUid,
      actorEmail: clampStr(callerEmail, 200),
      actorName: clampStr(callerEmail, 120),
      action: 'TRANSFER_SHOP_OWNERSHIP',
      entityType: 'tenant',
      entityId: tenantId,
      summary: auditSummary,
      previousValue: clampStr(previousOwnerUid, 400),
      newValue: clampStr(newOwnerUid, 400),
      createdAt: serverTimestamp(),
    };
    tx.set(doc(db, 'auditLogs', platformAuditId), auditPayload);
    tx.set(doc(db, 'tenants', tenantId, 'auditLogs', tenantAuditId), auditPayload);

    // G. Platform notification targeting the transferred shop
    tx.set(doc(db, 'platformNotifications', notifId), {
      title: 'Shop Ownership Transfer Approved',
      message: clampStr(
        `Ownership of "${tenantName}" has been officially transferred to ${newOwnerFullName} (${newOwnerEmail}). All existing shop data and settings have been preserved.`,
        800
      ),
      targetTenantId: tenantId,
      severity: 'info',
      createdBy: callerUid,
      createdAt: serverTimestamp(),
    });

    return {
      tenantId,
      tenantName,
      newOwnerUid,
      newOwnerEmail,
      previousOwnerUid,
      previousOwnerPreservedAsAdmin: previousOwnerIsAdmin,
      transferredAtIso: nowIso,
    };
  });
}

async function rejectOwnershipTransferViaTransaction(
  requestId: string,
  rejectionReason: string
): Promise<void> {
  const cleanReason = clampStr(rejectionReason.trim(), 500);
  if (cleanReason.length < 3) {
    throw new Error('Please provide a clear rejection reason (at least 3 characters).');
  }
  const session = await verifySystemAdminSession('rejecting shop ownership transfers');
  const { callerUid, callerEmail } = session;

  const nowIso = new Date().toISOString();
  const auditId = generateSafeId('aud_otr_rej');

  await runTransaction(db, async (tx) => {
    const reqRef = doc(db, 'ownershipTransferRequests', requestId);
    const reqSnap = await tx.get(reqRef);
    if (!reqSnap.exists()) {
      throw new Error('Ownership transfer request not found.');
    }
    const reqData = reqSnap.data() as Record<string, unknown>;
    const curStatus = String(reqData.status || '');
    if (curStatus !== 'pending' && curStatus !== 'accepted_by_recipient' && curStatus !== 'invited') {
      throw new Error(`This transfer has already been processed (status: ${curStatus}).`);
    }
    if (String(reqData.requestedByUid || '') === callerUid) {
      throw new Error('Self-review of ownership transfer requests is prohibited.');
    }

    const reqNormalizedKey = String(reqData.normalizedShopName || '').trim();
    const lockRef =
      reqNormalizedKey && OWNERSHIP_VALID_ID_REGEX.test(reqNormalizedKey)
        ? doc(db, 'ownershipTransferLocks', reqNormalizedKey)
        : null;
    const lockSnap = lockRef ? await tx.get(lockRef) : null;

    tx.update(reqRef, {
      status: 'rejected',
      rejectionReason: cleanReason,
      approvedByUid: callerUid,
      approvedByEmail: clampStr(callerEmail, 200),
      reviewedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });

    tx.set(doc(db, 'auditLogs', auditId), {
      tenantId: '',
      actorUid: callerUid,
      actorEmail: clampStr(callerEmail, 200),
      actorName: clampStr(callerEmail, 120),
      action: 'REJECT_SHOP_OWNERSHIP_TRANSFER',
      entityType: 'ownershipTransfer',
      entityId: requestId,
      summary: clampStr(
        `Rejected ownership transfer request for "${String(reqData.requestedShopName || '')}" by ${String(reqData.requestedByEmail || '')}: ${cleanReason}`,
        400
      ),
      previousValue: 'pending',
      newValue: 'rejected',
      createdAt: serverTimestamp(),
    });

    if (lockRef && lockSnap && lockSnap.exists()) {
      const lockData = lockSnap.data() as Record<string, unknown>;
      if (String(lockData.status || '') === 'pending') {
        tx.set(lockRef, {
          normalizedShopName: reqNormalizedKey,
          requestId: String(lockData.requestId || requestId),
          requestedByUid: String(lockData.requestedByUid || reqData.requestedByUid || ''),
          status: 'closed',
          updatedAt: serverTimestamp(),
        });
      }
    }
  });
}

export async function approveOwnershipTransferAdmin(
  requestId: string,
  tenantId: string
): Promise<{
  tenantId: string;
  tenantName: string;
  newOwnerUid: string;
  newOwnerEmail: string;
  previousOwnerUid: string;
  previousOwnerPreservedAsAdmin: boolean;
  transferredAtIso: string;
}> {
  const session = await verifySystemAdminSession('approving shop ownership transfers');
  const { signal, cleanup } = createTimeoutAbortController(25_000);
  let res;
  try {
    res = await safeFetchJson<{
      success?: boolean;
      tenantId?: string;
      tenantName?: string;
      newOwnerUid?: string;
      newOwnerEmail?: string;
      previousOwnerUid?: string;
      previousOwnerPreservedAsAdmin?: boolean;
      transferredAtIso?: string;
      error?: string;
    }>(`/api/admin/ownership-transfers/${encodeURIComponent(requestId)}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.idToken}`,
      },
      body: JSON.stringify({ tenantId }),
      signal,
    });
  } finally {
    cleanup();
  }

  if (res.ok && res.data?.success) {
    return {
      tenantId: res.data.tenantId || tenantId,
      tenantName: res.data.tenantName || '',
      newOwnerUid: res.data.newOwnerUid || '',
      newOwnerEmail: res.data.newOwnerEmail || '',
      previousOwnerUid: res.data.previousOwnerUid || '',
      previousOwnerPreservedAsAdmin: Boolean(res.data.previousOwnerPreservedAsAdmin),
      transferredAtIso: res.data.transferredAtIso || new Date().toISOString(),
    };
  }

  // If the backend API route is unreachable (e.g. static host without /api/* deployed), run the
  // exact same atomic Firestore transaction directly under the verified System Admin session.
  if (shouldFallbackToFirestoreTransaction(res.errorCode, res.status)) {
    try {
      return await approveOwnershipTransferViaTransaction(requestId, tenantId);
    } catch (txErr) {
      throw formatAdminFirestoreError(txErr, session, 'shop ownership transfer approval');
    }
  }

  throw new Error(res.data?.error || res.error || 'Ownership transfer approval failed.');
}

export async function rejectOwnershipTransferAdmin(
  requestId: string,
  rejectionReason: string
): Promise<void> {
  const session = await verifySystemAdminSession('rejecting shop ownership transfers');
  const { signal, cleanup } = createTimeoutAbortController(20_000);
  let res;
  try {
    res = await safeFetchJson<{ success?: boolean; error?: string }>(
      `/api/admin/ownership-transfers/${encodeURIComponent(requestId)}/reject`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.idToken}`,
        },
        body: JSON.stringify({ rejectionReason: rejectionReason.trim() }),
        signal,
      }
    );
  } finally {
    cleanup();
  }

  if (res.ok && res.data?.success) {
    return;
  }

  if (shouldFallbackToFirestoreTransaction(res.errorCode, res.status)) {
    try {
      await rejectOwnershipTransferViaTransaction(requestId, rejectionReason);
      return;
    } catch (txErr) {
      throw formatAdminFirestoreError(txErr, session, 'shop ownership transfer rejection');
    }
  }

  throw new Error(res.data?.error || res.error || 'Could not reject ownership transfer request.');
}

// =========================================================================
// DIRECT SYSTEM ADMIN "CHANGE SHOP OWNER" (ATOMIC FIRESTORE TRANSACTION)
// =========================================================================

export interface ChangeShopOwnerResult {
  tenantId: string;
  tenantName: string;
  newOwnerUid: string;
  newOwnerEmail: string;
  newOwnerName: string;
  newOwnerRole: string;
  previousOwnerUid: string;
  previousOwnerEmail: string;
  previousOwnerPreservedAsAdmin: boolean;
  reassignedAtIso: string;
  verified: boolean;
  verificationSummary: string;
}

/**
 * Directly reassigns ownership of an existing shop to another registered user.
 * Exclusively executable by an authenticated, verified System Admin.
 * - Executes all critical database updates atomically via Firestore runTransaction.
 * - Preserves original Shop ID and ALL existing shop data (products, sales, expenses,
 *   customers, debts, staff, reports, SMS settings, subscription).
 * - Grants the new owner full Shop Owner access (never grants System Admin privileges).
 * - Removes the previous owner's Shop Owner privileges for this shop (preserving super_admin if applicable).
 * - Reads back and verifies the new owner's access immediately after commit.
 */
export async function changeShopOwnerAdmin(
  tenantId: string,
  newOwnerUid: string
): Promise<ChangeShopOwnerResult> {
  const cleanTenantId = tenantId.trim();
  const cleanNewOwnerUid = newOwnerUid.trim();
  if (!OWNERSHIP_VALID_ID_REGEX.test(cleanTenantId)) {
    throw new Error('Invalid Shop ID.');
  }
  if (!OWNERSHIP_VALID_ID_REGEX.test(cleanNewOwnerUid)) {
    throw new Error('Invalid user UID selected.');
  }

  // 1. Verify caller is an authorized System Admin with a freshly refreshed ID token
  const session = await verifySystemAdminSession('changing shop ownership');
  const { callerUid, callerEmail } = session;

  // 2. Pre-read target shop to check previous owner's other shops (cannot run queries inside tx)
  let preTenantSnap;
  try {
    preTenantSnap = await getDoc(doc(db, 'tenants', cleanTenantId));
  } catch (err) {
    throw formatAdminFirestoreError(err, session, `reading shop "${cleanTenantId}"`);
  }
  if (!preTenantSnap.exists()) {
    throw new Error(`Shop (${cleanTenantId}) was not found.`);
  }
  const preTenantData = preTenantSnap.data() as Record<string, unknown>;
  const prePreviousOwnerUid = String(preTenantData.ownerId || '').trim();

  let otherOwnedTenantIds: string[] = [];
  if (
    prePreviousOwnerUid &&
    prePreviousOwnerUid !== cleanNewOwnerUid &&
    OWNERSHIP_VALID_ID_REGEX.test(prePreviousOwnerUid)
  ) {
    try {
      const ownedSnap = await getDocs(
        query(collection(db, 'tenants'), where('ownerId', '==', prePreviousOwnerUid), limit(30))
      );
      otherOwnedTenantIds = ownedSnap.docs
        .map((d) => d.id)
        .filter((id) => id !== cleanTenantId && OWNERSHIP_VALID_ID_REGEX.test(id));
    } catch (err) {
      throw formatAdminFirestoreError(err, session, 'checking previous owner shops');
    }
  }

  const nowIso = new Date().toISOString();
  const platformAuditId = generateSafeId('aud_own');
  const tenantAuditId = generateSafeId('aud_ownt');
  const notifId = generateSafeId('ntf_own');

  // 3. Atomic Firestore transaction (ALL reads strictly before ALL writes)
  let txResult;
  try {
    txResult = await runTransaction(db, async (tx) => {
      const tenantRef = doc(db, 'tenants', cleanTenantId);
      const newOwnerUserRef = doc(db, 'users', cleanNewOwnerUid);

      const [tenantSnap, newOwnerSnap] = await Promise.all([
        tx.get(tenantRef),
        tx.get(newOwnerUserRef),
      ]);

      if (!tenantSnap.exists()) {
        throw new Error(`Shop (${cleanTenantId}) was not found.`);
      }
      if (!newOwnerSnap.exists()) {
        throw new Error('Selected user account was not found in registered users.');
      }

      const tenantData = tenantSnap.data() as Record<string, unknown>;
      const newOwnerData = newOwnerSnap.data() as Record<string, unknown>;

      const tenantName = String(tenantData.name || cleanTenantId).trim() || cleanTenantId;
      const previousOwnerUid = String(tenantData.ownerId || '').trim();
      const newOwnerEmail = String(newOwnerData.email || '').trim().toLowerCase();
      const newOwnerName =
        (typeof newOwnerData.displayName === 'string' && newOwnerData.displayName.trim()) ||
        newOwnerEmail ||
        'Shop Owner';
      const newOwnerPhone =
        typeof newOwnerData.phone === 'string' ? newOwnerData.phone.trim() : '';

      if (!newOwnerEmail) {
        throw new Error('Selected user does not have a valid registered email address.');
      }
      if (previousOwnerUid === cleanNewOwnerUid) {
        throw new Error(`${newOwnerEmail} is already the current owner of "${tenantName}".`);
      }

      const hasValidPrevOwner =
        Boolean(previousOwnerUid) &&
        previousOwnerUid !== cleanNewOwnerUid &&
        OWNERSHIP_VALID_ID_REGEX.test(previousOwnerUid);
      const prevOwnerUserRef = hasValidPrevOwner ? doc(db, 'users', previousOwnerUid) : null;
      const prevOwnerAdminRef = hasValidPrevOwner ? doc(db, 'admins', previousOwnerUid) : null;
      const prevOwnerEmpRef = hasValidPrevOwner
        ? doc(db, 'tenants', cleanTenantId, 'employees', previousOwnerUid)
        : null;

      const [prevOwnerSnap, prevOwnerAdminSnap, prevOwnerEmpSnap] = await Promise.all([
        prevOwnerUserRef ? tx.get(prevOwnerUserRef) : Promise.resolve(null),
        prevOwnerAdminRef ? tx.get(prevOwnerAdminRef) : Promise.resolve(null),
        prevOwnerEmpRef ? tx.get(prevOwnerEmpRef) : Promise.resolve(null),
      ]);

      const prevOwnerData =
        prevOwnerSnap && prevOwnerSnap.exists()
          ? (prevOwnerSnap.data() as Record<string, unknown>)
          : null;
      const prevOwnerEmail = String(prevOwnerData?.email || tenantData.ownerEmail || '').trim();
      const previousOwnerIsAdmin = Boolean(
        String(prevOwnerData?.role || '') === 'super_admin' ||
          (prevOwnerAdminSnap && prevOwnerAdminSnap.exists())
      );

      // Strictly NEVER grant System Admin privileges to ordinary shop owners or staff
      const assignedNewOwnerRole =
        String(newOwnerData.role || '') === 'super_admin' ? 'super_admin' : 'shop_owner';

      const existingNewAuth = Array.isArray(newOwnerData.authorizedTenantIds)
        ? (newOwnerData.authorizedTenantIds as unknown[]).filter(
            (id): id is string => typeof id === 'string' && OWNERSHIP_VALID_ID_REGEX.test(id)
          )
        : [];
      const nextNewOwnerAuth = Array.from(new Set([...existingNewAuth, cleanTenantId])).slice(0, 20);

      // --- ALL WRITES BEGIN HERE ---

      // A. Update ONLY ownership fields on existing shop — ZERO other fields or subcollections touched!
      tx.update(tenantRef, {
        ownerId: cleanNewOwnerUid,
        ownerName: clampStr(newOwnerName, 120),
        ownerEmail: clampStr(newOwnerEmail, 200),
        updatedAt: serverTimestamp(),
      });

      // B. Grant full Shop Owner access on the selected user's profile
      tx.update(newOwnerUserRef, {
        role: assignedNewOwnerRole,
        tenantId: cleanTenantId,
        authorizedTenantIds: nextNewOwnerAuth,
        displayName: clampStr(newOwnerName, 120),
        phone: clampStr(newOwnerPhone, 40),
        updatedAt: serverTimestamp(),
      });

      // C. Remove previous owner's Shop Owner privileges for this shop
      if (prevOwnerUserRef && prevOwnerData) {
        const prevAuthRaw = Array.isArray(prevOwnerData.authorizedTenantIds)
          ? (prevOwnerData.authorizedTenantIds as unknown[]).filter(
              (id): id is string =>
                typeof id === 'string' && OWNERSHIP_VALID_ID_REGEX.test(id) && id !== cleanTenantId
            )
          : [];
        const nextPrevAuth = Array.from(new Set([...prevAuthRaw, ...otherOwnedTenantIds])).slice(0, 20);
        const prevCurrentTenant = String(prevOwnerData.tenantId || '');
        const nextPrevTenantId =
          prevCurrentTenant === cleanTenantId ? nextPrevAuth[0] || '' : prevCurrentTenant;

        let nextPrevRole = String(prevOwnerData.role || 'customer');
        if (previousOwnerIsAdmin) {
          nextPrevRole = 'super_admin';
        } else if (otherOwnedTenantIds.length > 0) {
          nextPrevRole = 'shop_owner';
        } else if (nextPrevRole === 'shop_owner') {
          nextPrevRole = 'customer';
        }

        tx.update(prevOwnerUserRef, {
          role: nextPrevRole,
          tenantId: nextPrevTenantId,
          authorizedTenantIds: nextPrevAuth,
          updatedAt: serverTimestamp(),
        });
      }

      // D. Deactivate any residual employee record for previous owner on this shop
      if (prevOwnerEmpRef && prevOwnerEmpSnap && prevOwnerEmpSnap.exists()) {
        const prevEmpData = prevOwnerEmpSnap.data() as Record<string, unknown>;
        if (prevEmpData.isActive === true) {
          tx.update(prevOwnerEmpRef, {
            isActive: false,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // E. Immutable Platform & Tenant Audit Logs
      const auditSummary = clampStr(
        `Changed owner of "${tenantName}" (${cleanTenantId}) from ${prevOwnerEmail || previousOwnerUid || 'previous_owner'} to ${newOwnerEmail} (${cleanNewOwnerUid})`,
        400
      );
      const auditPayload = {
        tenantId: cleanTenantId,
        actorUid: callerUid,
        actorEmail: clampStr(callerEmail, 200),
        actorName: clampStr(callerEmail, 120),
        action: 'CHANGE_SHOP_OWNER',
        entityType: 'tenant',
        entityId: cleanTenantId,
        summary: auditSummary,
        previousValue: clampStr(previousOwnerUid, 400),
        newValue: clampStr(cleanNewOwnerUid, 400),
        createdAt: serverTimestamp(),
      };
      tx.set(doc(db, 'auditLogs', platformAuditId), auditPayload);
      tx.set(doc(db, 'tenants', cleanTenantId, 'auditLogs', tenantAuditId), auditPayload);

      // F. Notify the shop so the new owner sees confirmation on sign-in
      tx.set(doc(db, 'platformNotifications', notifId), {
        title: 'Shop Ownership Assigned',
        message: clampStr(
          `You have been assigned as the Shop Owner of "${tenantName}" (${newOwnerEmail}). All existing shop records, inventory, sales, customers, SMS settings, and subscription data have been preserved.`,
          800
        ),
        targetTenantId: cleanTenantId,
        severity: 'info',
        createdBy: callerUid,
        createdAt: serverTimestamp(),
      });

      return {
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
      };
    });
  } catch (err) {
    throw formatAdminFirestoreError(err, session, `changing shop owner for "${cleanTenantId}"`);
  }

  // 4. Post-reassignment live verification read-back
  const [verifiedTenantSnap, verifiedNewOwnerSnap] = await Promise.all([
    getDoc(doc(db, 'tenants', cleanTenantId)),
    getDoc(doc(db, 'users', cleanNewOwnerUid)),
  ]);

  const vTenant = verifiedTenantSnap.exists()
    ? (verifiedTenantSnap.data() as Record<string, unknown>)
    : null;
  const vNewOwner = verifiedNewOwnerSnap.exists()
    ? (verifiedNewOwnerSnap.data() as Record<string, unknown>)
    : null;

  const tenantOwnerMatches =
    vTenant?.ownerId === cleanNewOwnerUid &&
    String(vTenant?.ownerEmail || '').toLowerCase() === txResult.newOwnerEmail;
  const userProfileMatches =
    vNewOwner?.tenantId === cleanTenantId &&
    Array.isArray(vNewOwner?.authorizedTenantIds) &&
    (vNewOwner.authorizedTenantIds as unknown[]).includes(cleanTenantId) &&
    (vNewOwner?.role === 'shop_owner' || vNewOwner?.role === 'super_admin');

  const verified = Boolean(tenantOwnerMatches && userProfileMatches);
  const verificationSummary = verified
    ? `Verified: ${txResult.newOwnerEmail} (UID: ${cleanNewOwnerUid}) now owns "${txResult.tenantName}" (${cleanTenantId}) with full Shop Owner permissions.`
    : 'Reassignment saved, but live verification read-back could not confirm every field. Please refresh and inspect the shop row.';

  return {
    ...txResult,
    verified,
    verificationSummary,
  };
}

// =========================================================
// MULTI-SHOP OWNER MANAGEMENT, CROSS-SHOP TRANSFERS & COMBINED BILLING
// =========================================================

export async function updateOwnerShopLifecycleStatus(
  tenantId: string,
  shopStatus: 'active' | 'inactive' | 'archived',
  reason?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const path = `tenants/${tenantId}`;
  try {
    const patch: Record<string, unknown> = {
      shopStatus,
      updatedAt: serverTimestamp(),
    };
    if (shopStatus === 'archived') {
      patch.archivedAtIso = new Date().toISOString();
    } else {
      patch.archivedAtIso = '';
    }
    await updateDoc(doc(db, 'tenants', tenantId), patch);
    await logAuditEvent({
      tenantId,
      action: 'UPDATE_SHOP_LIFECYCLE_STATUS',
      entityType: 'tenant',
      entityId: tenantId,
      summary: clampStr(
        `Changed shop status to "${shopStatus}"${reason ? ` (${reason})` : ''}`,
        400
      ),
      newValue: shopStatus,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchOwnerConsolidatedDatasets(
  ownedTenants: Tenant[],
  includeFinancials: boolean
): Promise<
  Array<{
    tenant: Tenant;
    sales: Sale[];
    saleFinancials: SaleFinancial[];
    products: Product[];
    productCosts: ProductCost[];
    customers: Customer[];
    debts: Debt[];
    debtPayments: DebtPayment[];
    expenses: Expense[];
    savingsActivities: SavingsActivity[];
    savingsTransactions: SavingsTransaction[];
    employees: Employee[];
    followUps: FollowUpItem[];
    dosageFollowUps: DosageFollowUp[];
  }>
> {
  const datasets = await Promise.all(
    ownedTenants.map(async (t) => {
      const tid = t.id;
      const [
        sales,
        saleFinancials,
        products,
        productCosts,
        customers,
        debts,
        debtPayments,
        expenses,
        savingsActivities,
        savingsTransactions,
        employees,
        followUps,
        dosageFollowUps,
      ] = await Promise.all([
        listSales(tid).catch(() => []),
        includeFinancials ? listSaleFinancials(tid).catch(() => []) : Promise.resolve([]),
        listProducts(tid).catch(() => []),
        includeFinancials ? listProductCosts(tid).catch(() => []) : Promise.resolve([]),
        listCustomers(tid).catch(() => []),
        listDebts(tid).catch(() => []),
        listDebtPayments(tid).catch(() => []),
        listExpenses(tid).catch(() => []),
        listSavingsActivities(tid).catch(() => []),
        listSavingsTransactions(tid).catch(() => []),
        listEmployees(tid).catch(() => []),
        listFollowUps(tid).catch(() => []),
        listDosageFollowUps(tid).catch(() => []),
      ]);
      return {
        tenant: t,
        sales,
        saleFinancials,
        products,
        productCosts,
        customers,
        debts,
        debtPayments,
        expenses,
        savingsActivities,
        savingsTransactions,
        employees,
        followUps,
        dosageFollowUps,
      };
    })
  );
  return datasets;
}

export async function executeCrossShopStockTransfer(params: {
  sourceTenantId: string;
  destinationTenantId: string;
  productId: string;
  quantity: number;
  notes?: string;
}): Promise<{
  transferNumber: string;
  sourceTransferId: string;
  destinationTransferId: string;
  sourceRemainingStock: number;
  destinationNewStock: number;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken(true);
  const res = await safeFetchJson<{
    success?: boolean;
    error?: string;
    transferNumber?: string;
    sourceTransferId?: string;
    destinationTransferId?: string;
    sourceRemainingStock?: number;
    destinationNewStock?: number;
  }>('/api/owner/stock-transfer', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || 'Cross-shop stock transfer failed.');
  }
  return {
    transferNumber: res.data.transferNumber || '',
    sourceTransferId: res.data.sourceTransferId || '',
    destinationTransferId: res.data.destinationTransferId || '',
    sourceRemainingStock: res.data.sourceRemainingStock ?? 0,
    destinationNewStock: res.data.destinationNewStock ?? 0,
  };
}

export async function manageCrossShopEmployee(params: {
  action: 'assign_to_shop' | 'transfer_shop' | 'suspend' | 'activate' | 'update_permissions';
  sourceTenantId?: string;
  targetTenantId: string;
  employeeUid: string;
  employeeEmail: string;
  fullName: string;
  role: StaffRole;
  permissions: StaffPermissions;
  deactivateSource?: boolean;
  reason?: string;
}): Promise<{ success: boolean; message: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken(true);
  const res = await safeFetchJson<{ success?: boolean; error?: string; message?: string }>(
    '/api/owner/employees/cross-shop-assign',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    }
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || 'Failed to update employee shop assignment.');
  }
  return { success: true, message: res.data.message || 'Employee updated successfully.' };
}

export async function submitCombinedSubscriptionPayments(params: {
  allocations: Array<{
    tenantId: string;
    tenantName: string;
    planId: string;
    planName: string;
    amount: number;
    discountAmount?: number;
    currency: string;
  }>;
  paymentMethod: ExpensePaymentMethod;
  transactionReference: string;
  proofUrl?: string;
}): Promise<{ combinedBatchId: string; paymentIds: string[]; combinedTotalAmount: number }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken(true);
  const res = await safeFetchJson<{
    success?: boolean;
    error?: string;
    combinedBatchId?: string;
    paymentIds?: string[];
    combinedTotalAmount?: number;
  }>('/api/owner/subscriptions/submit-combined', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || 'Failed to submit subscription payment.');
  }
  return {
    combinedBatchId: res.data.combinedBatchId || '',
    paymentIds: res.data.paymentIds || [],
    combinedTotalAmount: res.data.combinedTotalAmount || 0,
  };
}

export async function adminReviewCombinedSubscriptionBatch(params: {
  paymentIds: string[];
  decision: 'approved' | 'rejected';
  adminNotes: string;
}): Promise<{ processedCount: number; skippedCount: number }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken(true);
  const res = await safeFetchJson<{
    success?: boolean;
    error?: string;
    processedCount?: number;
    skippedCount?: number;
  }>('/api/admin/subscriptions/review-combined', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || 'Failed to review combined subscription batch.');
  }
  return {
    processedCount: res.data.processedCount || 0,
    skippedCount: res.data.skippedCount || 0,
  };
}

export async function adminUpdateShopSubscriptionDiscount(params: {
  tenantId: string;
  discountAmount: number;
  discountNote: string;
  priceOverride?: number;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const patch: Record<string, unknown> = {
    subscriptionDiscountAmount: clampNonNeg(params.discountAmount),
    subscriptionDiscountNote: clampStr(params.discountNote, 240),
    updatedAt: serverTimestamp(),
  };
  if (typeof params.priceOverride === 'number' && params.priceOverride >= 0) {
    patch.subscriptionPriceOverride = clampNonNeg(params.priceOverride);
  }
  await updateDoc(doc(db, 'tenants', params.tenantId), patch);
  await logAuditEvent({
    tenantId: params.tenantId,
    action: 'ADMIN_SUBSCRIPTION_DISCOUNT_UPDATE',
    entityType: 'tenant',
    entityId: params.tenantId,
    summary: clampStr(
      `Configured shop subscription discount TZS ${Math.round(params.discountAmount).toLocaleString()}${params.discountNote ? ` (${params.discountNote})` : ''}`,
      400
    ),
    newValue: String(params.discountAmount),
  });
}

// =========================================================================
// SUPER ADMIN COMMUNICATION CENTER (TEMPLATES, RECIPIENTS, BROADCAST, LOGS)
// =========================================================================

export interface AdminCommDirectoryResponse {
  shops: Array<{
    id: string;
    name: string;
    ownerId: string;
    ownerName: string;
    phone: string;
    email: string;
    region: string;
    district: string;
    subscriptionStatus: string;
    businessType: string;
  }>;
  shopOwners: PlatformCommRecipient[];
  staffMembers: PlatformCommRecipient[];
  customers: PlatformCommRecipient[];
  allUsers: PlatformCommRecipient[];
  smsGateway: {
    configured: boolean;
    enabled: boolean;
    senderId: string;
    balance: string;
  };
}

async function loadAdminCommDirectoryFromFirestore(filterTenantId?: string): Promise<AdminCommDirectoryResponse> {
  const [tenantsSnap, usersSnap, platSnap] = await Promise.all([
    getDocs(collection(db, 'tenants')),
    getDocs(collection(db, 'users')),
    getDoc(doc(db, 'platformSettings', 'default')).catch(() => null),
  ]);

  const pickFirstPhone = (...candidates: unknown[]): string => {
    for (const c of candidates) {
      const s = String(c ?? '').trim();
      if (s.length >= 7) return s;
    }
    return '';
  };

  const userByUid = new Map<string, Record<string, unknown>>();
  const userByEmail = new Map<string, Record<string, unknown>>();
  const rawUsers: Array<Record<string, unknown> & { id: string }> = usersSnap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    const uid = String(data.uid || d.id).trim();
    const emailLower = String(data.email || '').trim().toLowerCase();
    const rec = { ...data, id: d.id };
    if (uid) userByUid.set(uid, rec);
    if (emailLower) userByEmail.set(emailLower, rec);
    return rec;
  });

  const tenantNameMap = new Map<string, string>();
  const shops: AdminCommDirectoryResponse['shops'] = tenantsSnap.docs
    .map((d) => {
      const t = d.data() as Record<string, unknown>;
      const id = d.id;
      const name = String(t.name || 'Unnamed Shop').trim();
      tenantNameMap.set(id, name);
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

  const shopOwners: PlatformCommRecipient[] = [];
  for (const s of shops) {
    if (filterTenantId && s.id !== filterTenantId) continue;
    const ownerUser =
      (s.ownerId ? userByUid.get(s.ownerId) : undefined) ||
      (s.email ? userByEmail.get(s.email.toLowerCase()) : undefined);
    const rawPhone = pickFirstPhone(ownerUser?.phone, ownerUser?.phoneNumber, s.phone);
    const check = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
    const ownerEmail = String(ownerUser?.email || s.email || '').trim();
    const ownerName = String(ownerUser?.displayName || ownerUser?.fullName || s.ownerName || s.name).trim();
    shopOwners.push({
      key: `owner:${s.id}:${s.ownerId || ownerEmail || rawPhone || s.name}`,
      name: ownerName,
      phone: rawPhone,
      normalizedPhone: check?.valid ? check.normalized : '',
      email: ownerEmail,
      role: 'shop_owner',
      tenantId: s.id,
      tenantName: s.name,
      uid: s.ownerId || String(ownerUser?.uid || ownerUser?.id || ''),
      groupLabel: [s.region, s.district].filter(Boolean).join(' · ') || s.businessType || 'Shop Owner',
    });
  }

  const allUsers: PlatformCommRecipient[] = [];
  for (const u of rawUsers) {
    const uid = String(u.uid || u.id).trim();
    const tid = String(u.tenantId || '').trim();
    const authIds = Array.isArray(u.authorizedTenantIds)
      ? u.authorizedTenantIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    if (filterTenantId && tid !== filterTenantId && !authIds.includes(filterTenantId)) continue;
    const matchingShop = tid ? shops.find((s) => s.id === tid) : shops.find((s) => s.ownerId === uid);
    const rawPhone = pickFirstPhone(u.phone, u.phoneNumber, matchingShop?.phone);
    const check = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
    const roleRaw = String(u.role || 'user').trim();
    const mappedRole: PlatformCommRecipient['role'] =
      roleRaw === 'shop_owner'
        ? 'shop_owner'
        : roleRaw === 'shop_staff'
          ? 'staff'
          : roleRaw === 'customer'
            ? 'customer'
            : 'user';
    const effectiveTid = tid || matchingShop?.id || '';
    allUsers.push({
      key: `user:${uid}`,
      name: String(u.displayName || u.fullName || u.email || 'Registered User').trim(),
      phone: rawPhone,
      normalizedPhone: check?.valid ? check.normalized : '',
      email: String(u.email || '').trim(),
      role: mappedRole,
      tenantId: effectiveTid,
      tenantName: effectiveTid ? tenantNameMap.get(effectiveTid) || effectiveTid : 'Platform User',
      uid,
      groupLabel: roleRaw,
    });
  }

  const targetShops = filterTenantId ? shops.filter((s) => s.id === filterTenantId) : shops.slice(0, 120);
  const staffMembers: PlatformCommRecipient[] = [];
  const customers: PlatformCommRecipient[] = [];

  for (let i = 0; i < targetShops.length; i += 8) {
    const batch = targetShops.slice(i, i + 8);
    const batchResults = await Promise.all(
      batch.map(async (shop) => {
        const [empsSnap, custsSnap] = await Promise.all([
          getDocs(collection(db, 'tenants', shop.id, 'employees')).catch(() => null),
          getDocs(collection(db, 'tenants', shop.id, 'customers')).catch(() => null),
        ]);
        return { shop, empsSnap, custsSnap };
      })
    );

    for (const { shop, empsSnap, custsSnap } of batchResults) {
      if (empsSnap) {
        for (const d of empsSnap.docs) {
          const e = d.data() as Record<string, unknown>;
          if (e.isActive === false) continue;
          const empUid = String(e.userId || e.uid || d.id).trim();
          const empEmail = String(e.email || '').trim();
          const linkedUser =
            (empUid ? userByUid.get(empUid) : undefined) ||
            (empEmail ? userByEmail.get(empEmail.toLowerCase()) : undefined);
          const rawPhone = pickFirstPhone(e.phone, e.whatsappPhone, linkedUser?.phone, linkedUser?.phoneNumber);
          const check = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
          staffMembers.push({
            key: `staff:${shop.id}:${d.id}`,
            name: String(e.fullName || e.name || linkedUser?.displayName || empEmail || 'Staff Member').trim(),
            phone: rawPhone,
            normalizedPhone: check?.valid ? check.normalized : '',
            email: empEmail || String(linkedUser?.email || '').trim(),
            role: 'staff',
            tenantId: shop.id,
            tenantName: shop.name,
            uid: empUid,
            groupLabel: String(e.customRoleName || e.role || e.position || 'Staff').trim(),
          });
        }
      }

      if (custsSnap) {
        for (const d of custsSnap.docs) {
          const c = d.data() as Record<string, unknown>;
          const rawPhone = pickFirstPhone(c.phone, c.whatsappPhone, c.altPhone, c.mobile);
          const check = rawPhone ? normalizeAndValidatePhone(rawPhone) : null;
          const groupLabel = String(c.customerGroup || c.customerType || c.category || c.segment || shop.name).trim();
          customers.push({
            key: `cust:${shop.id}:${d.id}`,
            name: String(c.fullName || c.name || 'Customer').trim(),
            phone: rawPhone,
            normalizedPhone: check?.valid ? check.normalized : '',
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
  }

  const platData = platSnap?.exists() ? (platSnap.data() as Record<string, unknown>) : null;
  return {
    shops,
    shopOwners,
    staffMembers,
    customers,
    allUsers,
    smsGateway: {
      configured: Boolean(platData?.platformSmsHasToken),
      enabled: Boolean(platData?.platformSmsEnabled),
      senderId: String(platData?.platformSmsSenderId || '').trim(),
      balance: String(platData?.platformSmsBalance || '').trim(),
    },
  };
}

export async function fetchAdminCommDirectory(tenantId?: string): Promise<AdminCommDirectoryResponse> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const qs = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
  let apiResult: AdminCommDirectoryResponse | null = null;
  let apiError = '';

  try {
    const res = await safeFetchJson<AdminCommDirectoryResponse & { success?: boolean; error?: string }>(
      `/api/admin/communication/recipients${qs}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      }
    );
    if (res.ok && res.data?.success) {
      apiResult = {
        shops: res.data.shops || [],
        shopOwners: res.data.shopOwners || [],
        staffMembers: res.data.staffMembers || [],
        customers: res.data.customers || [],
        allUsers: res.data.allUsers || [],
        smsGateway: res.data.smsGateway || { configured: false, enabled: false, senderId: '', balance: '' },
      };
      // If API returned real records, return immediately
      if (
        apiResult.shops.length > 0 ||
        apiResult.allUsers.length > 0 ||
        apiResult.customers.length > 0 ||
        apiResult.staffMembers.length > 0
      ) {
        return apiResult;
      }
    } else {
      apiError = res.error || 'Backend recipients endpoint unavailable.';
    }
  } catch (err) {
    apiError = err instanceof Error ? err.message : 'Backend recipients request failed.';
  }

  // Fallback directly to authenticated Super Admin Firestore SDK collections so real records always load
  try {
    const direct = await loadAdminCommDirectoryFromFirestore(tenantId);
    if (apiResult?.smsGateway?.configured && !direct.smsGateway.configured) {
      direct.smsGateway = apiResult.smsGateway;
    }
    return direct;
  } catch (directErr) {
    if (apiResult) return apiResult;
    const detail = directErr instanceof Error ? directErr.message : '';
    throw new Error(apiError || detail || 'Failed to load platform recipients directory.');
  }
}

export interface AdminCommBroadcastResult {
  success: boolean;
  logId: string;
  status: PlatformCommDeliveryStatus;
  totalRecipients: number;
  smsRecipientCount: number;
  inAppTenantCount: number;
  inAppDeliveredCount?: number;
  sentCount: number;
  acceptedCount?: number;
  deliveredCount: number;
  rejectedCount?: number;
  failedCount: number;
  pendingCount: number;
  retryCount?: number;
  estimatedSmsSegments: number;
  errorSummary?: string;
  deduplicated?: boolean;
  recipients?: PlatformCommRecipientLog[];
}

export async function sendAdminCommBroadcast(params: {
  title: string;
  message: string;
  channel: PlatformCommChannel;
  recipientMethod: PlatformCommRecipientMethod;
  templateId?: string;
  templateName?: string;
  severity?: 'info' | 'warning' | 'urgent';
  broadcastAllTenants?: boolean;
  idempotencyKey?: string;
  recipients: Array<{
    name: string;
    phone?: string;
    normalizedPhone?: string;
    tenantId?: string;
    tenantName?: string;
    role?: string;
    uid?: string;
  }>;
  targetTenantIds?: string[];
}): Promise<AdminCommBroadcastResult> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<AdminCommBroadcastResult & { error?: string }>(
    '/api/admin/communication/broadcast',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    }
  );
  if (!res.ok || !res.data) {
    throw new Error(res.error || 'Failed to send broadcast.');
  }
  return res.data;
}

export async function fetchAdminCommBroadcastRecipients(
  logId: string
): Promise<{ log: PlatformCommLog | null; recipients: PlatformCommRecipientLog[] }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const safeId = sanitizeId(logId, 'comm');
  try {
    const idToken = await user.getIdToken();
    const res = await safeFetchJson<{
      success: boolean;
      log?: PlatformCommLog;
      recipients?: PlatformCommRecipientLog[];
      error?: string;
    }>(`/api/admin/communication/broadcast/${encodeURIComponent(safeId)}/recipients`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (res.ok && res.data && Array.isArray(res.data.recipients)) {
      return {
        log: res.data.log || null,
        recipients: res.data.recipients,
      };
    }
  } catch {
    // Fallback to direct authenticated Firestore read below
  }

  const [logSnap, rcptSnap] = await Promise.all([
    getDoc(doc(db, 'platformCommLogs', safeId)),
    getDocs(query(collection(db, 'platformCommLogs', safeId, 'recipients'), limit(500))),
  ]);
  const log = logSnap.exists() ? ({ id: logSnap.id, ...logSnap.data() } as PlatformCommLog) : null;
  const recipients = mapDocs<PlatformCommRecipientLog>(rcptSnap).sort((a, b) => a.id.localeCompare(b.id));
  return { log, recipients };
}

export interface AdminCommRetryResult {
  success: boolean;
  logId: string;
  retriedCount: number;
  newlyAcceptedOrDelivered: number;
  stillFailedCount: number;
  preservedSucceededCount: number;
  status?: PlatformCommDeliveryStatus;
  sentCount?: number;
  acceptedCount?: number;
  deliveredCount?: number;
  pendingCount?: number;
  rejectedCount?: number;
  failedCount?: number;
  retryCount?: number;
  errorSummary?: string;
  message?: string;
  deduplicated?: boolean;
  recipients: PlatformCommRecipientLog[];
}

export async function retryAdminCommFailedRecipients(
  logId: string,
  options?: { recipientIds?: string[]; idempotencyKey?: string }
): Promise<AdminCommRetryResult> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const safeId = sanitizeId(logId, 'comm');
  const res = await safeFetchJson<AdminCommRetryResult & { error?: string }>(
    `/api/admin/communication/broadcast/${encodeURIComponent(safeId)}/retry-failed`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        recipientIds: options?.recipientIds,
        idempotencyKey: options?.idempotencyKey,
      }),
    }
  );
  if (!res.ok || !res.data) {
    throw new Error(res.error || 'Failed to retry failed SMS recipients.');
  }
  return res.data;
}

export interface AdminCommRefreshDlrResult {
  success: boolean;
  logId: string;
  checkedCount: number;
  updatedCount: number;
  status?: PlatformCommDeliveryStatus;
  sentCount?: number;
  acceptedCount?: number;
  deliveredCount?: number;
  pendingCount?: number;
  rejectedCount?: number;
  failedCount?: number;
  errorSummary?: string;
  message?: string;
  recipients: PlatformCommRecipientLog[];
}

export async function refreshAdminCommDeliveryReports(logId: string): Promise<AdminCommRefreshDlrResult> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const safeId = sanitizeId(logId, 'comm');
  const res = await safeFetchJson<AdminCommRefreshDlrResult & { error?: string }>(
    `/api/admin/communication/broadcast/${encodeURIComponent(safeId)}/refresh-reports`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({}),
    }
  );
  if (!res.ok || !res.data) {
    throw new Error(res.error || 'Failed to refresh NextSMS delivery reports.');
  }
  return res.data;
}

export async function listPlatformCommTemplates(): Promise<PlatformCommTemplate[]> {
  const path = 'platformCommTemplates';
  try {
    const q = query(collection(db, 'platformCommTemplates'), orderBy('updatedAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return mapDocs<PlatformCommTemplate>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function savePlatformCommTemplate(input: {
  id?: string;
  name: string;
  category: PlatformCommTemplateCategory;
  language: 'en' | 'sw' | 'bilingual';
  title: string;
  body: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const isEdit = Boolean(input.id);
  const templateId = input.id ? sanitizeId(input.id, 'tpl') : generateSafeId('tpl');
  const path = `platformCommTemplates/${templateId}`;
  try {
    if (isEdit) {
      await updateDoc(doc(db, 'platformCommTemplates', templateId), {
        name: clampStr(input.name, 120),
        category: input.category,
        language: input.language,
        title: clampStr(input.title, 140),
        body: clampStr(input.body, 1200),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'platformCommTemplates', templateId), {
        name: clampStr(input.name, 120),
        category: input.category,
        language: input.language,
        title: clampStr(input.title, 140),
        body: clampStr(input.body, 1200),
        isDefault: false,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return templateId;
  } catch (err) {
    handleFirestoreError(err, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deletePlatformCommTemplate(templateId: string): Promise<void> {
  const path = `platformCommTemplates/${templateId}`;
  try {
    await deleteDoc(doc(db, 'platformCommTemplates', templateId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listPlatformCommLogs(maxRows = 100): Promise<PlatformCommLog[]> {
  const path = 'platformCommLogs';
  try {
    const q = query(collection(db, 'platformCommLogs'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return mapDocs<PlatformCommLog>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface DirectStaffCreateResult {
  success: boolean;
  employeeUid: string;
  loginEmail: string;
  loginPhone: string;
  temporaryPassword: string;
  emailVerificationSent: boolean;
  passwordResetEmailSent: boolean;
  welcomeSmsSent: boolean;
  welcomeSmsError?: string;
  message: string;
}

export async function createStaffDirectly(params: {
  tenantId: string;
  fullName: string;
  phone?: string;
  email?: string;
  jobTitle?: string;
  branchName?: string;
  role: StaffRole;
  isActive: boolean;
  temporaryPassword?: string;
  permissions: StaffPermissions;
  sendResetEmail?: boolean;
  sendWelcomeSms?: boolean;
}): Promise<DirectStaffCreateResult> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<DirectStaffCreateResult & { error?: string }>(
    '/api/team/create-staff-direct',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    }
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || 'Failed to create staff account.');
  }
  return res.data;
}

export async function assignExistingUserToShop(params: {
  tenantId: string;
  identifier: string;
  fullName?: string;
  jobTitle?: string;
  branchName?: string;
  role: StaffRole;
  permissions: StaffPermissions;
  ownedShopIds?: string[];
}): Promise<{
  success: boolean;
  employeeUid?: string;
  email?: string;
  fullName?: string;
  message: string;
  requiresActivationLink?: boolean;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<{
    success?: boolean;
    employeeUid?: string;
    email?: string;
    fullName?: string;
    message?: string;
    requiresActivationLink?: boolean;
    error?: string;
  }>('/api/team/assign-existing-user', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data?.success) {
    if (res.data?.requiresActivationLink) {
      return {
        success: false,
        requiresActivationLink: true,
        message: res.error || 'User not located directly. Send an Email/SMS activation link instead.',
      };
    }
    throw new Error(res.error || 'Failed to assign existing user.');
  }
  return {
    success: true,
    employeeUid: res.data.employeeUid,
    email: res.data.email,
    fullName: res.data.fullName,
    message: res.data.message || 'Existing user assigned to shop.',
  };
}

export async function sendStaffInviteSms(params: {
  tenantId: string;
  phone: string;
  staffName: string;
  inviteCode: string;
  activationUrl: string;
  roleLabel: string;
}): Promise<{ success: boolean; sentTo: string; message: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<{ success?: boolean; sentTo?: string; message?: string; error?: string }>(
    '/api/team/send-invite-sms',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    }
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || 'Failed to send SMS invitation.');
  }
  return {
    success: true,
    sentTo: res.data.sentTo || params.phone,
    message: res.data.message || 'SMS invitation sent.',
  };
}

export async function triggerStaffPasswordReset(
  tenantId: string,
  employeeId: string
): Promise<{ success: boolean; message: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const idToken = await user.getIdToken();
  const res = await safeFetchJson<{ success?: boolean; message?: string; error?: string }>(
    '/api/team/reset-staff-password',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ tenantId, employeeId }),
    }
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.error || 'Failed to trigger password reset.');
  }
  return {
    success: true,
    message: res.data.message || 'Password reset email sent.',
  };
}







