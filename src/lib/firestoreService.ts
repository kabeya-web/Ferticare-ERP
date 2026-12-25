import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  clampNonNeg,
  clampStr,
  generateReceiptNumber,
  generateSafeId,
  sanitizeId,
  todayIsoDate,
} from './format';
import {
  FIELD_LIMITS,
  type AuditLog,
  type BillingCycle,
  type BusinessType,
  type CommunicationLog,
  type Customer,
  type CustomerOrder,
  type CustomerType,
  type Debt,
  type DebtPayment,
  type Employee,
  type Expense,
  type ExpensePaymentMethod,
  type FinanceEntry,
  type FollowUpConversation,
  type FollowUpItem,
  type FollowUpStatus,
  type FulfilmentMethod,
  type ImportBatch,
  type ImportBatchSnapshot,
  type ImportTemplateType,
  type LineItem,
  type MessageTemplate,
  type OrderStatus,
  type PaymentMethod,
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
  type SavingsActivity,
  type SavingsTransaction,
  type SmsCampaign,
  type SmsConfig,
  type StaffInvite,
  type StaffPermissions,
  type StaffRole,
  type StockMovement,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type SubscriptionStatus,
  type Supplier,
  type SupplierTransaction,
  type SupportTicket,
  type Tenant,
  type TenantSettings,
  type UserProfile,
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

    await updateDoc(doc(db, 'users', user.uid), {
      role: 'shop_owner',
      tenantId,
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

    await updateDoc(doc(db, 'tenants', tenantId), patch);
    await logAuditEvent({
      tenantId,
      action: 'ADMIN_UPDATE_TENANT',
      entityType: 'tenant',
      entityId: tenantId,
      summary: `Platform admin updated shop details${updates.isVerified !== undefined ? ` (verified=${updates.isVerified})` : ''}`,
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
    await setDoc(doc(db, 'tenants', tenantId, 'settings', 'default'), {
      tenantId,
      whatsappProvider: data.whatsappProvider,
      whatsappPhoneNumberId: clampStr(data.whatsappPhoneNumberId, FIELD_LIMITS.NAME_MAX),
      whatsappBusinessAccountId: clampStr(data.whatsappBusinessAccountId, FIELD_LIMITS.NAME_MAX),
      senderDisplayName: clampStr(data.senderDisplayName, FIELD_LIMITS.NAME_MAX),
      receiptFooter: clampStr(data.receiptFooter, 300),
      defaultTaxRate: Math.min(100, clampNonNeg(data.defaultTaxRate)),
      followUpDays: Math.min(365, Math.max(0, Math.round(Number(data.followUpDays) || 0))),
      showOutOfStock: Boolean(data.showOutOfStock),
      updatedAt: serverTimestamp(),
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

// Customer-safe public marketplace catalog (NEVER exposes buying prices or raw stock quantities)
export async function listPublicProductsForShop(tenantId: string, maxRows = 200): Promise<PublicProduct[]> {
  try {
    const q = query(collection(db, 'tenants', tenantId, 'publicProducts'), limit(maxRows));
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
    imageUrl?: string;
    sellingPrice: number;
    stockQuantity: number;
    unit: string;
    isPublic: boolean;
    requiresPrescription?: boolean;
    hideWhenOutOfStock?: boolean;
    showOutOfStock?: boolean;
  }
): Promise<void> {
  const pubRef = doc(db, 'tenants', tenant.id, 'publicProducts', product.id);
  const shouldPublish = product.isPublic && !(product.hideWhenOutOfStock && product.stockQuantity <= 0);
  if (!shouldPublish) {
    try {
      await deleteDoc(pubRef);
    } catch {
      // May not exist
    }
    return;
  }
  await setDoc(pubRef, {
    productId: product.id,
    tenantId: tenant.id,
    tenantName: clampStr(tenant.name, FIELD_LIMITS.NAME_MAX),
    sku: clampStr(product.sku || '', FIELD_LIMITS.SKU_MAX),
    name: clampStr(product.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
    brandName: clampStr(product.brandName || '', FIELD_LIMITS.NAME_MAX),
    genericName: clampStr(product.genericName || '', FIELD_LIMITS.NAME_MAX),
    strength: clampStr(product.strength || '', 80),
    dosageForm: clampStr(product.dosageForm || '', 80),
    packaging: clampStr(product.packaging || '', 100),
    category: clampStr(product.category || 'Other', FIELD_LIMITS.CATEGORY_MAX),
    description: clampStr(product.description || '', FIELD_LIMITS.LONG_NOTES_MAX),
    imageUrl: clampStr(product.imageUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
    sellingPrice: clampNonNeg(product.sellingPrice),
    currency: clampStr(tenant.currency || 'TZS', FIELD_LIMITS.CURRENCY_MAX),
    isAvailable: product.stockQuantity > 0 || product.showOutOfStock === false,
    requiresPrescription: Boolean(product.requiresPrescription),
    unit: clampStr(product.unit || 'pcs', 32),
    updatedAt: serverTimestamp(),
  });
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
    imageUrl?: string;
    purchasePrice: number;
    suggestedBuyingPrice?: number;
    sellingPrice: number;
    stockQuantity: number;
    lowStockThreshold: number;
    expiryDate: string;
    unit: string;
    isPublic: boolean;
    requiresPrescription?: boolean;
    hideWhenOutOfStock?: boolean;
    showOutOfStock?: boolean;
  },
  options?: { isOwnerOrAdmin?: boolean; tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'> }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const productId = input.id ? sanitizeId(input.id, 'prod') : generateSafeId('prod');
  const path = `tenants/${tenantId}/products/${productId}`;
  const isOwnerOrAdmin = Boolean(options?.isOwnerOrAdmin);

  try {
    // Store purchasePrice: 0 on staff-visible /products doc so staff cannot read buying price.
    // Authoritative buyingPrice is persisted exclusively in admin-only /productCosts!
    await setDoc(doc(db, 'tenants', tenantId, 'products', productId), {
      tenantId,
      sku: clampStr(input.sku || productId.toUpperCase(), FIELD_LIMITS.SKU_MAX),
      name: clampStr(input.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
      brandName: clampStr(input.brandName || '', FIELD_LIMITS.NAME_MAX),
      genericName: clampStr(input.genericName || '', FIELD_LIMITS.NAME_MAX),
      strength: clampStr(input.strength || '', 80),
      dosageForm: clampStr(input.dosageForm || '', 80),
      packaging: clampStr(input.packaging || '', 100),
      category: clampStr(input.category || 'Other', FIELD_LIMITS.CATEGORY_MAX),
      description: clampStr(input.description, FIELD_LIMITS.LONG_NOTES_MAX),
      imageUrl: clampStr(input.imageUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
      purchasePrice: 0,
      sellingPrice: clampNonNeg(input.sellingPrice),
      stockQuantity: clampNonNeg(input.stockQuantity),
      lowStockThreshold: clampNonNeg(input.lowStockThreshold),
      expiryDate: clampStr(input.expiryDate, 32),
      unit: clampStr(input.unit || 'pcs', 32),
      isPublic: Boolean(input.isPublic),
      requiresPrescription: Boolean(input.requiresPrescription),
      hideWhenOutOfStock: Boolean(input.hideWhenOutOfStock),
      showOutOfStock: input.showOutOfStock !== undefined ? Boolean(input.showOutOfStock) : false,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (isOwnerOrAdmin) {
      await saveProductCost(
        tenantId,
        productId,
        clampNonNeg(input.purchasePrice),
        clampNonNeg(input.suggestedBuyingPrice ?? input.purchasePrice)
      );
    }

    if (options?.tenantMeta) {
      await syncPublicProductDoc(options.tenantMeta, {
        id: productId,
        sku: input.sku || productId.toUpperCase(),
        name: input.name,
        brandName: input.brandName,
        genericName: input.genericName,
        strength: input.strength,
        dosageForm: input.dosageForm,
        packaging: input.packaging,
        category: input.category,
        description: input.description,
        imageUrl: input.imageUrl,
        sellingPrice: input.sellingPrice,
        stockQuantity: input.stockQuantity,
        unit: input.unit || 'pcs',
        isPublic: input.isPublic,
        requiresPrescription: input.requiresPrescription,
        hideWhenOutOfStock: input.hideWhenOutOfStock,
        showOutOfStock: input.showOutOfStock !== undefined ? Boolean(input.showOutOfStock) : false,
      });
    }

    if (input.stockQuantity > 0) {
      const movId = generateSafeId('mov');
      await setDoc(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
        tenantId,
        productId,
        productName: clampStr(input.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
        type: 'in',
        quantityChange: clampNonNeg(input.stockQuantity),
        previousStock: 0,
        newStock: clampNonNeg(input.stockQuantity),
        reason: 'Initial opening stock',
        performedBy: user.uid,
        performedByName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
        createdAt: serverTimestamp(),
      });
    }

    await logAuditEvent({
      tenantId,
      action: 'CREATE_PRODUCT',
      entityType: 'product',
      entityId: productId,
      summary: `Added product "${input.name}" (Sell: ${input.sellingPrice}, Stock: ${input.stockQuantity})`,
    });
    return productId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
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
    imageUrl?: string;
    purchasePrice: number;
    suggestedBuyingPrice?: number;
    sellingPrice: number;
    stockQuantity: number;
    lowStockThreshold: number;
    expiryDate: string;
    unit: string;
    isPublic: boolean;
    requiresPrescription?: boolean;
    hideWhenOutOfStock?: boolean;
    showOutOfStock?: boolean;
  },
  options?: {
    isOwnerOrAdmin?: boolean;
    existingPurchasePrice?: number;
    tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>;
  }
): Promise<void> {
  const path = `tenants/${tenantId}/products/${productId}`;
  const isOwnerOrAdmin = Boolean(options?.isOwnerOrAdmin);
  try {
    const patch: Record<string, unknown> = {
      sku: clampStr(updates.sku, FIELD_LIMITS.SKU_MAX),
      name: clampStr(updates.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
      brandName: clampStr(updates.brandName || '', FIELD_LIMITS.NAME_MAX),
      genericName: clampStr(updates.genericName || '', FIELD_LIMITS.NAME_MAX),
      strength: clampStr(updates.strength || '', 80),
      dosageForm: clampStr(updates.dosageForm || '', 80),
      packaging: clampStr(updates.packaging || '', 100),
      category: clampStr(updates.category, FIELD_LIMITS.CATEGORY_MAX),
      description: clampStr(updates.description, FIELD_LIMITS.LONG_NOTES_MAX),
      imageUrl: clampStr(updates.imageUrl || '', FIELD_LIMITS.MEDIA_DATA_MAX),
      sellingPrice: clampNonNeg(updates.sellingPrice),
      stockQuantity: clampNonNeg(updates.stockQuantity),
      lowStockThreshold: clampNonNeg(updates.lowStockThreshold),
      expiryDate: clampStr(updates.expiryDate, 32),
      unit: clampStr(updates.unit, 32),
      isPublic: Boolean(updates.isPublic),
      requiresPrescription: Boolean(updates.requiresPrescription),
      hideWhenOutOfStock: Boolean(updates.hideWhenOutOfStock),
      showOutOfStock: updates.showOutOfStock !== undefined ? Boolean(updates.showOutOfStock) : false,
      updatedAt: serverTimestamp(),
    };
    if (isOwnerOrAdmin) {
      // Zero legacy purchasePrice on /products doc once migrated to /productCosts
      patch.purchasePrice = 0;
    } else if (typeof options?.existingPurchasePrice === 'number') {
      patch.purchasePrice = options.existingPurchasePrice;
    }

    await updateDoc(doc(db, 'tenants', tenantId, 'products', productId), patch);

    if (isOwnerOrAdmin) {
      await saveProductCost(
        tenantId,
        productId,
        clampNonNeg(updates.purchasePrice),
        clampNonNeg(updates.suggestedBuyingPrice ?? updates.purchasePrice)
      );
    }

    if (options?.tenantMeta) {
      await syncPublicProductDoc(options.tenantMeta, {
        id: productId,
        sku: updates.sku,
        name: updates.name,
        brandName: updates.brandName,
        genericName: updates.genericName,
        strength: updates.strength,
        dosageForm: updates.dosageForm,
        packaging: updates.packaging,
        category: updates.category,
        description: updates.description,
        imageUrl: updates.imageUrl,
        sellingPrice: updates.sellingPrice,
        stockQuantity: updates.stockQuantity,
        unit: updates.unit,
        isPublic: updates.isPublic,
        requiresPrescription: updates.requiresPrescription,
        hideWhenOutOfStock: updates.hideWhenOutOfStock,
        showOutOfStock: updates.showOutOfStock !== undefined ? Boolean(updates.showOutOfStock) : false,
      });
    }

    await logAuditEvent({
      tenantId,
      action: 'UPDATE_PRODUCT',
      entityType: 'product',
      entityId: productId,
      summary: `Updated product "${updates.name}" (Sell: ${updates.sellingPrice}, Stock: ${updates.stockQuantity})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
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

    await updateDoc(doc(db, 'tenants', tenantId, 'customers', customerId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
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
  const totalAmount = clampNonNeg(subtotal - discount);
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

  // Strip costPrice to 0 on staff-visible /sales doc so staff never see buying cost
  const sanitizedItems: LineItem[] = params.items.map((i) => ({
    ...i,
    costPrice: 0,
  }));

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
    if (customerPhone) salePayload.customerPhone = customerPhone;
    if (customerLocation) salePayload.customerLocation = customerLocation;
    if (directCost > 0) salePayload.directCost = directCost;
    if (params.orderId) salePayload.orderId = sanitizeId(params.orderId, 'ord');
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

    batch.set(doc(db, 'tenants', tenantId, 'sales', saleId), salePayload);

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

    await logAuditEvent({
      tenantId,
      action: 'RECORD_SALE',
      entityType: 'sale',
      entityId: saleId,
      summary: `Sale ${receiptNumber} for ${customerName} (Total: ${totalAmount}, Paid: ${amountPaid})`,
    });

    const savedSale: Sale = {
      id: saleId,
      tenantId,
      receiptNumber,
      orderId: params.orderId,
      customerId,
      customerName,
      customerPhone: customerPhone || undefined,
      customerLocation: customerLocation || undefined,
      items: sanitizedItems,
      itemsDescription: params.itemsDescription,
      subtotal,
      discount,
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
        const debtMethod: ExpensePaymentMethod = payment.method === 'credit' ? 'cash' : payment.method;
        batch.set(doc(db, 'tenants', tenantId, 'debtPayments', dPayId), {
          tenantId,
          debtId: linkedDebt.id,
          customerId: linkedDebt.customerId,
          customerName: linkedDebt.customerName,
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

export async function deleteExpense(tenantId: string, expenseId: string): Promise<void> {
  const path = `tenants/${tenantId}/expenses/${expenseId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'expenses', expenseId));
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
  const path = `tenants/${tenantId}/savingsActivities/${activityId}`;
  const recordedByName = clampStr(user.displayName || user.email || 'Admin', FIELD_LIMITS.NAME_MAX);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tenants', tenantId, 'savingsActivities', activityId), {
      tenantId,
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
      summary: `Recorded savings/investment "${input.name}" (${contribution} via ${input.account})`,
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
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const amt = clampNonNeg(params.amount);
  if (amt <= 0) throw new Error('Contribution must be greater than 0.');
  const txId = generateSafeId('savtx');
  const newContrib = clampNonNeg(activity.contributionAmount + amt);
  const newOutstanding = clampNonNeg(newContrib - activity.principalReturned);
  const path = `tenants/${tenantId}/savingsActivities/${activity.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'savingsActivities', activity.id), {
      contributionAmount: newContrib,
      outstandingBalance: newOutstanding,
      status: 'active',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', tenantId, 'savingsTransactions', txId), {
      tenantId,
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
      summary: `Added contribution of ${amt} to "${activity.name}"`,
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
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const amt = clampNonNeg(params.amount);
  if (amt <= 0) throw new Error('Withdrawal or return amount must be greater than 0.');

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
      principalReturned: newPrincipalReturned,
      profitReceived: newProfitReceived,
      outstandingBalance: newOutstanding,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', tenantId, 'savingsTransactions', txId), {
      tenantId,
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
      summary: `Recorded withdrawal/return of ${amt} from "${activity.name}" (Principal: ${principalPortion}, Profit: ${profitPortion})`,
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
    status?: FollowUpStatus;
    reason: string;
    recommendedAction: string;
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
  const path = `tenants/${tenantId}/followUps/${followUpId}`;

  try {
    await setDoc(doc(db, 'tenants', tenantId, 'followUps', followUpId), {
      tenantId,
      customerId: input.customerId || '',
      customerName: clampStr(input.customerName, FIELD_LIMITS.NAME_MAX),
      customerPhone: clampStr(input.customerPhone, FIELD_LIMITS.PHONE_MAX),
      dueDate: clampStr(input.dueDate || today, 32),
      status: computedStatus,
      reason: clampStr(input.reason, 300),
      recommendedAction: clampStr(input.recommendedAction || '', 300),
      lastVisitDate: clampStr(input.lastVisitDate || '', 32),
      previousPurchasesSummary: clampStr(input.previousPurchasesSummary || '', 300),
      customerNotes: clampStr(input.customerNotes || '', 600),
      conversations: [],
      assignedToUid: user.uid,
      assignedToName: clampStr(user.displayName || user.email || 'Staff', FIELD_LIMITS.NAME_MAX),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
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
    batch.update(doc(db, 'tenants', tenantId, 'followUps', item.id), {
      conversations: nextConversations,
      status: entry.nextStatus,
      dueDate: entry.nextFollowUpDate ? clampStr(entry.nextFollowUpDate, 32) : item.dueDate,
      updatedAt: serverTimestamp(),
    });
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
  updates: { status?: FollowUpStatus; dueDate?: string; customerNotes?: string }
): Promise<void> {
  const path = `tenants/${tenantId}/followUps/${itemId}`;
  try {
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.status) patch.status = updates.status;
    if (updates.dueDate) patch.dueDate = clampStr(updates.dueDate, 32);
    if (updates.customerNotes !== undefined) patch.customerNotes = clampStr(updates.customerNotes, 600);
    await updateDoc(doc(db, 'tenants', tenantId, 'followUps', itemId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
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

export async function listStaffInvitesForOwner(uid: string): Promise<StaffInvite[]> {
  const path = 'staffInvites';
  try {
    const q = query(collection(db, 'staffInvites'), where('createdBy', '==', uid), limit(100));
    const snap = await getDocs(q);
    return mapDocs<StaffInvite>(snap);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createStaffInvite(
  tenant: Tenant,
  input: {
    email: string;
    fullName: string;
    role: StaffRole;
    permissions: StaffPermissions;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const inviteId = generateSafeId('INV').toUpperCase();
  const path = `staffInvites/${inviteId}`;
  try {
    await setDoc(doc(db, 'staffInvites', inviteId), {
      tenantId: tenant.id,
      tenantName: clampStr(tenant.name, FIELD_LIMITS.NAME_MAX),
      email: clampStr(input.email.toLowerCase(), FIELD_LIMITS.EMAIL_MAX),
      fullName: clampStr(input.fullName, FIELD_LIMITS.NAME_MAX),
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
      status: 'pending',
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId: tenant.id,
      action: 'CREATE_STAFF_INVITE',
      entityType: 'staffInvite',
      entityId: inviteId,
      summary: `Invited ${input.fullName} (${input.email}) as ${input.role}`,
    });
    return inviteId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeStaffInvite(inviteId: string, tenantId = ''): Promise<void> {
  const path = `staffInvites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'staffInvites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'REVOKE_STAFF_INVITE',
      entityType: 'staffInvite',
      entityId: inviteId,
      summary: `Revoked staff invite ${inviteId}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function claimStaffInvite(inviteId: string): Promise<string> {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error('Must be signed in with a verified email.');
  const cleanId = inviteId.trim();
  const invPath = `staffInvites/${cleanId}`;
  try {
    const invSnap = await getDoc(doc(db, 'staffInvites', cleanId));
    if (!invSnap.exists()) throw new Error('Invite code not found or unauthorized for your email.');
    const invite = { id: invSnap.id, ...invSnap.data() } as StaffInvite;
    if (invite.status !== 'pending') throw new Error('This invite has already been claimed or revoked.');
    if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new Error(`This invite is assigned to ${invite.email}. Sign in with that account.`);
    }

    const empPayload: Record<string, unknown> = {
      tenantId: invite.tenantId,
      userId: user.uid,
      inviteId: invite.id,
      email: user.email,
      fullName: clampStr(invite.fullName || user.displayName || 'Staff Member', FIELD_LIMITS.NAME_MAX),
      role: invite.role,
      canManageSales: Boolean(invite.canManageSales),
      canManageInventory: Boolean(invite.canManageInventory),
      canManageExpenses: Boolean(invite.canManageExpenses),
      canManageCustomers: Boolean(invite.canManageCustomers),
      canManageDebts: Boolean(invite.canManageDebts),
      canViewReports: Boolean(invite.canViewReports),
      isActive: true,
      createdAt: serverTimestamp(),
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
    ];
    for (const k of optKeys) {
      if (typeof invite[k] === 'boolean') empPayload[k] = invite[k];
    }

    await setDoc(doc(db, 'tenants', invite.tenantId, 'employees', user.uid), empPayload);

    await updateDoc(doc(db, 'staffInvites', invite.id), {
      status: 'claimed',
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'users', user.uid), {
      role: 'shop_staff',
      tenantId: invite.tenantId,
      updatedAt: serverTimestamp(),
    });

    return invite.tenantId;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('Invite') || err.message.includes('assigned'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, invPath);
  }
}

export async function updateEmployeePermissions(
  tenantId: string,
  employeeId: string,
  updates: {
    fullName: string;
    role: StaffRole;
    isActive: boolean;
  } & StaffPermissions
): Promise<void> {
  const path = `tenants/${tenantId}/employees/${employeeId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'employees', employeeId), {
      fullName: clampStr(updates.fullName, FIELD_LIMITS.NAME_MAX),
      role: updates.role,
      canViewDashboard: Boolean(updates.canViewDashboard ?? true),
      canManageSales: Boolean(updates.canManageSales),
      canManageOrders: Boolean(updates.canManageOrders),
      canManageMarketplace: Boolean(updates.canManageMarketplace),
      canManageInventory: Boolean(updates.canManageInventory),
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
      isActive: Boolean(updates.isActive),
      updatedAt: serverTimestamp(),
    });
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
    category: 'follow_up' | 'debt_reminder' | 'check_in' | 'broadcast';
    message: string;
    status: 'sent' | 'logged' | 'failed';
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const commId = generateSafeId('msg');
  const path = `tenants/${tenantId}/communications/${commId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'communications', commId), {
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
    });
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
    category: 'follow_up' | 'debt_reminder' | 'check_in' | 'broadcast';
    body: string;
  }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const tplId = generateSafeId('tpl');
  const path = `tenants/${tenantId}/messageTemplates/${tplId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'messageTemplates', tplId), {
      tenantId,
      name: clampStr(input.name, 100),
      category: input.category,
      body: clampStr(input.body, FIELD_LIMITS.MESSAGE_MAX),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return tplId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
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
  const sanitizedItems = params.items.map((i) => ({ ...i, costPrice: 0 }));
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

  const sanitizedItems = order.items.map((i) => ({ ...i, costPrice: 0 }));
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
  const defaults: Array<Parameters<typeof createSubscriptionPlan>[0]> = [
    {
      name: 'Monthly',
      billingCycle: 'monthly',
      price: 50000,
      currency: 'TZS',
      durationDays: 30,
      trialDays: 14,
      maxProducts: 500,
      maxEmployees: 5,
      maxUsers: 6,
      features: ['Full POS & Sales', 'Inventory & Expiry Alerts', 'Customer Care & Debts', 'Marketplace Storefront'],
      description: 'Flexible monthly access for pharmacies and fertility clinics.',
      isActive: true,
    },
    {
      name: 'Quarterly',
      billingCycle: 'quarterly',
      price: 150000,
      currency: 'TZS',
      durationDays: 90,
      trialDays: 14,
      maxProducts: 1500,
      maxEmployees: 10,
      maxUsers: 11,
      features: ['All Monthly features', 'SMS Campaigns & Follow-ups', 'Akiba & Investment Tracking', 'Priority Support'],
      description: '3-month billing plan for growing pharmacies.',
      isActive: true,
    },
    {
      name: 'Semi-Annual',
      billingCycle: 'semi_annual',
      price: 300000,
      currency: 'TZS',
      durationDays: 180,
      trialDays: 14,
      maxProducts: 5000,
      maxEmployees: 20,
      maxUsers: 21,
      features: ['All Quarterly features', 'Up to 20 staff accounts', 'Advanced Financial Reports', 'Full Audit Trail'],
      description: '6-month plan built for busy multi-staff clinics and pharmacies.',
      isActive: true,
    },
    {
      name: 'Annual',
      billingCycle: 'annual',
      price: 600000,
      currency: 'TZS',
      durationDays: 365,
      trialDays: 14,
      maxProducts: 20000,
      maxEmployees: 50,
      maxUsers: 51,
      features: ['All ERP modules unlocked', 'Up to 50 staff accounts', 'Verified Marketplace priority', 'Dedicated onboarding'],
      description: 'Full-year enterprise subscription for pharmacies and clinics.',
      isActive: true,
    },
  ];
  for (const plan of defaults) {
    await createSubscriptionPlan(plan);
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

export async function reviewSubscriptionPayment(
  payment: SubscriptionPayment,
  decision: 'approved' | 'rejected',
  adminNotes: string,
  planDurationDays = 30,
  planMaxEmployees?: number
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const path = `subscriptionPayments/${payment.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'subscriptionPayments', payment.id), {
      status: decision,
      adminNotes: clampStr(adminNotes, FIELD_LIMITS.NOTES_MAX),
      reviewedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    if (decision === 'approved') {
      const tenantSnap = await getDoc(doc(db, 'tenants', payment.tenantId));
      const existingExp = tenantSnap.exists()
        ? (tenantSnap.data().subscriptionExpiresAt as Timestamp | undefined)?.toDate()?.getTime() ?? Date.now()
        : Date.now();
      const baseMs = Math.max(Date.now(), existingExp);
      const nextExpiry = Timestamp.fromMillis(baseMs + planDurationDays * 86_400_000);
      const tenantPatch: Record<string, unknown> = {
        subscriptionPlanId: payment.planId,
        subscriptionPlanName: payment.planName,
        subscriptionStatus: 'active',
        subscriptionStartAt: serverTimestamp(),
        subscriptionExpiresAt: nextExpiry,
        updatedAt: serverTimestamp(),
      };
      if (planMaxEmployees && planMaxEmployees > 0) {
        tenantPatch.maxStaffAccounts = planMaxEmployees;
      }
      batch.update(doc(db, 'tenants', payment.tenantId), tenantPatch);
    }
    await batch.commit();
    await logAuditEvent({
      tenantId: payment.tenantId,
      action: decision === 'approved' ? 'APPROVE_SUBSCRIPTION_PAYMENT' : 'REJECT_SUBSCRIPTION_PAYMENT',
      entityType: 'subscriptionPayment',
      entityId: payment.id,
      summary: `${decision.toUpperCase()} payment ${payment.transactionReference} for ${payment.tenantName}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function adminUpdateTenantSubscription(
  tenantId: string,
  updates: {
    subscriptionStatus: SubscriptionStatus;
    subscriptionPlanId?: string;
    subscriptionPlanName?: string;
    extendDays?: number;
  }
): Promise<void> {
  const path = `tenants/${tenantId}`;
  try {
    const tenantSnap = await getDoc(doc(db, 'tenants', tenantId));
    if (!tenantSnap.exists()) throw new Error('Tenant not found');
    const data = tenantSnap.data();
    const curExp = (data.subscriptionExpiresAt as Timestamp | undefined)?.toDate()?.getTime() ?? Date.now();

    const patch: Record<string, unknown> = {
      subscriptionStatus: updates.subscriptionStatus,
      updatedAt: serverTimestamp(),
    };
    if (updates.subscriptionPlanId) patch.subscriptionPlanId = updates.subscriptionPlanId;
    if (updates.subscriptionPlanName) patch.subscriptionPlanName = updates.subscriptionPlanName;
    if (typeof updates.extendDays === 'number' && updates.extendDays !== 0) {
      const baseMs = updates.extendDays > 0 ? Math.max(Date.now(), curExp) : Date.now();
      patch.subscriptionExpiresAt = Timestamp.fromMillis(baseMs + updates.extendDays * 86_400_000);
    }

    await updateDoc(doc(db, 'tenants', tenantId), patch);
    await logAuditEvent({
      tenantId,
      action: 'ADMIN_SUBSCRIPTION_UPDATE',
      entityType: 'tenant',
      entityId: tenantId,
      summary: `Updated subscription status to ${updates.subscriptionStatus}${updates.extendDays ? ` (${updates.extendDays > 0 ? '+' : ''}${updates.extendDays}d)` : ''}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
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
    const q = query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    return mapDocs<UserProfile>(snap);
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
  input: { subject: string; message: string; priority: 'low' | 'medium' | 'high' }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const ticketId = generateSafeId('tkt');
  const path = `supportTickets/${ticketId}`;
  try {
    await setDoc(doc(db, 'supportTickets', ticketId), {
      tenantId: tenant.id,
      tenantName: clampStr(tenant.name, FIELD_LIMITS.NAME_MAX),
      submittedByUid: user.uid,
      submittedByEmail: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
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

export async function listPlatformNotifications(adminMode = false): Promise<PlatformNotification[]> {
  const path = 'platformNotifications';
  try {
    const q = adminMode
      ? query(collection(db, 'platformNotifications'), orderBy('createdAt', 'desc'), limit(50))
      : query(collection(db, 'platformNotifications'), where('targetTenantId', '==', 'all'), limit(20));
    const snap = await getDocs(q);
    return mapDocs<PlatformNotification>(snap);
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

