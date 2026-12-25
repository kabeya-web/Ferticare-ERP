import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'super_admin' | 'shop_owner' | 'shop_staff' | 'customer';
export type BusinessType = 'fertility_care' | 'pharmacy' | 'supplement_shop' | 'agro_input' | 'general_retail';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type BillingCycle = 'monthly' | 'quarterly' | 'semi_annual' | 'annual';
export type StaffRole = 'manager' | 'pharmacist' | 'cashier' | 'inventory_clerk' | 'accountant' | 'custom';
export type PaymentMethod = 'cash' | 'mobile_money' | 'bank_transfer' | 'card' | 'credit' | 'other';
export type ExpensePaymentMethod = 'cash' | 'mobile_money' | 'bank_transfer' | 'card' | 'other';

export type SaleStatus =
  | 'pending'
  | 'confirmed'
  | 'purchased'
  | 'ready_pickup'
  | 'ready_delivery'
  | 'delivered'
  | 'collected'
  | 'completed'
  | 'cancelled'
  | 'unspecified';

export type OrderStatus =
  | 'pending'
  | 'prescription_review'
  | 'accepted'
  | 'confirmed'
  | 'preparing'
  | 'processing'
  | 'ready_pickup'
  | 'ready_delivery'
  | 'completed'
  | 'cancelled';

export type ProductCategory =
  | 'Fertility Medicine'
  | 'Supplements'
  | 'Test Kits'
  | 'Consumables'
  | 'Consultation'
  | 'Other';

export type FulfilmentMethod = 'collection' | 'delivery' | 'both';
export type CustomerType = 'existing' | 'potential' | 'inactive';
export type FollowUpStatus = 'overdue' | 'due_today' | 'upcoming' | 'interested' | 'contacted' | 'completed';
export type SavingsAccount = 'cash' | 'bank_transfer' | 'mobile_money' | 'other';
export type SavingsActivityStatus = 'active' | 'matured' | 'completed' | 'overdue';

export const PRODUCT_CATEGORIES: ProductCategory[] = [
  'Fertility Medicine',
  'Supplements',
  'Test Kits',
  'Consumables',
  'Consultation',
  'Other',
];

export const BUSINESS_CATEGORY_PRESETS: Record<BusinessType, string[]> = {
  fertility_care: [
    'Fertility Medicine',
    'Supplements',
    'Test Kits',
    'Prescription Medicine',
    'Consumables',
    'Consultation',
    'Other',
  ],
  pharmacy: [
    'Prescription Medicine',
    'OTC Medicine',
    'Supplements',
    'Test Kits',
    'Personal Care',
    'Consumables',
    'Other',
  ],
  supplement_shop: [
    'Supplements',
    'Vitamins & Minerals',
    'Herbal & Wellness',
    'Fertility Support',
    'Protein & Nutrition',
    'Other',
  ],
  agro_input: [
    'Fertilizers',
    'Seeds',
    'Pesticides & Herbicides',
    'Fungicides',
    'Foliar Boosters',
    'Animal Health & Feeds',
    'Farm Tools & Equipment',
    'Other',
  ],
  general_retail: [
    'General Merchandise',
    'Health & Wellness',
    'Household Goods',
    'Consumables',
    'Accessories',
    'Other',
  ],
};

export function getCategoriesForBusinessType(businessType?: BusinessType): string[] {
  return BUSINESS_CATEGORY_PRESETS[businessType || 'fertility_care'] || PRODUCT_CATEGORIES;
}

export const SALE_STATUS_LABELS: Record<SaleStatus, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  purchased: 'Purchased',
  ready_pickup: 'Ready for pickup',
  ready_delivery: 'Ready for delivery',
  delivered: 'Delivered',
  collected: 'Collected',
  completed: 'Completed',
  cancelled: 'Cancelled',
  unspecified: 'Unspecified',
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Pending',
  prescription_review: 'Prescription Review',
  accepted: 'Accepted',
  confirmed: 'Confirmed',
  preparing: 'Preparing',
  processing: 'Processing',
  ready_pickup: 'Ready for Pickup',
  ready_delivery: 'Ready for Delivery',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const PHARMACY_SERVICES: string[] = [
  'Prescription dispensing',
  'Over-the-counter medicines',
  'Fertility medicines',
  'Family planning',
  'Blood pressure checks',
  'Blood sugar checks',
  'Pregnancy tests',
  'Counselling',
  'Home delivery',
  'Insurance accepted',
];

// Synchronized volumetric limits matching firebase-blueprint.json & firestore.rules
export const FIELD_LIMITS = {
  ID_MAX: 128,
  NAME_MAX: 120,
  PRODUCT_NAME_MAX: 160,
  SKU_MAX: 64,
  CATEGORY_MAX: 80,
  EMAIL_MAX: 200,
  PHONE_MAX: 40,
  ADDRESS_MAX: 240,
  NOTES_MAX: 400,
  LONG_NOTES_MAX: 800,
  MESSAGE_MAX: 1200,
  URL_MAX: 500,
  MEDIA_DATA_MAX: 200000,
  CURRENCY_MAX: 10,
  MAX_LINE_ITEMS: 50,
  MAX_PAYMENTS: 20,
  MAX_LIST_SMALL: 20,
} as const;

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  fertility_care: 'Fertility Care Clinic & Pharmacy',
  pharmacy: 'Pharmacy & Dispensary',
  supplement_shop: 'Supplement & Wellness Shop',
  agro_input: 'Fertilizer & Agro-Input Shop',
  general_retail: 'General Retail Business',
};

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  manager: 'Shop Manager',
  pharmacist: 'Pharmacist',
  cashier: 'Cashier / Sales Clerk',
  inventory_clerk: 'Inventory Clerk',
  accountant: 'Accountant',
  custom: 'Custom Role',
};

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  role: UserRole;
  tenantId: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SubscriptionPlan {
  id: string;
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
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Tenant {
  id: string;
  name: string;
  tagline?: string;
  businessType: BusinessType;
  ownerId: string;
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
  isVerified?: boolean;
  maxStaffAccounts?: number;
  currency: string;
  logoUrl: string;
  isPublicStorefront: boolean;
  subscriptionPlanId: string;
  subscriptionPlanName: string;
  subscriptionStatus: SubscriptionStatus;
  subscriptionStartAt: Timestamp | null;
  subscriptionExpiresAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StaffPermissions {
  canViewDashboard?: boolean;
  canManageSales: boolean;
  canManageOrders?: boolean;
  canManageMarketplace?: boolean;
  canManageInventory: boolean;
  canManageExpenses: boolean;
  canManageCustomers: boolean;
  canManageSms?: boolean;
  canManageFollowUps?: boolean;
  canManageDebts: boolean;
  canManageSavings?: boolean;
  canManageSuppliers?: boolean;
  canViewReports: boolean;
  canManageTeam?: boolean;
  canViewAuditTrail?: boolean;
  canManageSettings?: boolean;
}

export interface StaffInvite extends StaffPermissions {
  id: string;
  tenantId: string;
  tenantName: string;
  email: string;
  fullName: string;
  role: StaffRole;
  status: 'pending' | 'claimed' | 'revoked';
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Employee extends StaffPermissions {
  id: string;
  tenantId: string;
  userId: string;
  inviteId: string;
  email: string;
  fullName: string;
  role: StaffRole;
  isActive: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Product {
  id: string;
  tenantId: string;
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
  /** Note: For non-admin staff, authoritative buying price lives in /productCosts (admin-only). */
  purchasePrice: number;
  sellingPrice: number;
  stockQuantity: number;
  lowStockThreshold: number;
  expiryDate: string;
  unit: string;
  isPublic: boolean;
  requiresPrescription?: boolean;
  hideWhenOutOfStock?: boolean;
  showOutOfStock?: boolean;
  sourceRecordId?: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ProductCost {
  id: string;
  tenantId: string;
  productId: string;
  buyingPrice: number;
  suggestedBuyingPrice: number;
  updatedBy: string;
  updatedAt: Timestamp | null;
}

export interface PublicProduct {
  id: string;
  productId: string;
  tenantId: string;
  tenantName: string;
  sku: string;
  name: string;
  brandName: string;
  genericName: string;
  strength: string;
  dosageForm: string;
  packaging: string;
  category: string;
  description: string;
  imageUrl: string;
  sellingPrice: number;
  currency: string;
  isAvailable: boolean;
  requiresPrescription: boolean;
  unit: string;
  updatedAt: Timestamp | null;
}

export interface StockMovement {
  id: string;
  tenantId: string;
  productId: string;
  productName: string;
  type: 'in' | 'out' | 'adjustment' | 'sale' | 'return';
  quantityChange: number;
  previousStock: number;
  newStock: number;
  reason: string;
  performedBy: string;
  performedByName: string;
  createdAt: Timestamp | null;
}

export interface Customer {
  id: string;
  tenantId: string;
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
  totalPurchases: number;
  totalDebt: number;
  lastFollowUpDate: string;
  sourceRecordId?: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface LineItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  /** Zeroed on staff/public-visible docs; historical cost stored in SaleFinancial (admin-only). */
  costPrice: number;
  total: number;
  requiresPrescription?: boolean;
}

export interface SalePaymentRecord {
  amount: number;
  method: PaymentMethod;
  reference: string;
  paidAt: string;
  recordedBy: string;
}

export interface Sale {
  id: string;
  tenantId: string;
  receiptNumber: string;
  orderId?: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  customerLocation?: string;
  items: LineItem[];
  /** Preserves original comma-separated aggregate description for historical imports when line breakdown is unavailable. */
  itemsDescription?: string;
  subtotal: number;
  discount: number;
  directCost?: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  /** Authoritative historical cost lives in /saleFinancials (owner/admin only). */
  costOfGoods: number;
  paymentMethod: PaymentMethod;
  payments?: SalePaymentRecord[];
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  status: SaleStatus;
  fulfilmentType?: 'collection' | 'delivery';
  deliveryInfo?: string;
  soldByUid: string;
  soldByName: string;
  notes: string;
  saleDate: string;
  sourceRecordId?: string;
  reviewFlags?: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SaleFinancial {
  id: string;
  tenantId: string;
  saleId: string;
  receiptNumber: string;
  totalCost: number;
  directCost?: number;
  totalSales: number;
  profit: number;
  itemCosts: Array<{ productId: string; unitCost: number; qty: number; totalCost: number }>;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Expense {
  id: string;
  tenantId: string;
  title?: string;
  category: string;
  description: string;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  expenseDate: string;
  receiptUrl?: string;
  status?: 'active' | 'voided';
  sourceRecordId?: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Debt {
  id: string;
  tenantId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  saleId: string;
  originalAmount: number;
  amountPaid: number;
  balance: number;
  dueDate: string;
  status: 'open' | 'partial' | 'settled';
  notes: string;
  sourceRecordId?: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DebtPayment {
  id: string;
  tenantId: string;
  debtId: string;
  customerId: string;
  customerName: string;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  reference: string;
  paidDate?: string;
  source?: 'debt_repayment' | 'sale_payment' | 'advance_payment' | 'imported';
  sourceRecordId?: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt: Timestamp | null;
}

export interface Supplier {
  id: string;
  tenantId: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  productsSupplied: string;
  totalPurchased: number;
  totalPaid: number;
  outstandingBalance: number;
  notes: string;
  isActive: boolean;
  sourceRecordId?: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SupplierTransaction {
  id: string;
  tenantId: string;
  supplierId: string;
  supplierName: string;
  type: 'purchase' | 'payment';
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  reference: string;
  transactionDate: string;
  itemsSummary: string;
  notes: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt: Timestamp | null;
}

export interface CustomerOrder {
  id: string;
  tenantId: string;
  tenantName: string;
  orderNumber: string;
  customerUid: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  fulfilmentType?: 'collection' | 'delivery';
  items: LineItem[];
  totalAmount: number;
  amountPaid: number;
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  status: OrderStatus;
  requiresPrescription?: boolean;
  prescriptionUrl?: string;
  prescriptionNotes?: string;
  prescriptionStatus?: 'not_required' | 'pending' | 'approved' | 'rejected';
  prescriptionReviewedBy?: string;
  prescriptionReviewedAt?: string;
  completedSaleId?: string;
  completedReceiptNumber?: string;
  notes: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface FinanceEntry {
  id: string;
  tenantId: string;
  type: 'savings' | 'investment' | 'capital' | 'withdrawal';
  title: string;
  amount: number;
  entryDate: string;
  notes: string;
  recordedByUid: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SavingsActivity {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  account: SavingsAccount;
  contributionAmount: number;
  dateContributed: string;
  expectedReturnDate: string;
  amountExpected: number;
  principalReturned: number;
  profitReceived: number;
  outstandingBalance: number;
  status: SavingsActivityStatus;
  notes: string;
  documentUrl: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SavingsTransaction {
  id: string;
  tenantId: string;
  activityId: string;
  activityName: string;
  type: 'contribution' | 'principal_return' | 'profit' | 'withdrawal';
  account: SavingsAccount;
  amount: number;
  principalPortion: number;
  profitPortion: number;
  transactionDate: string;
  notes: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt: Timestamp | null;
}

export interface FollowUpConversation {
  date: string;
  staffName: string;
  method: 'call' | 'whatsapp' | 'sms' | 'in_person';
  notes: string;
  outcome: string;
  nextFollowUpDate: string;
}

export interface FollowUpItem {
  id: string;
  tenantId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  dueDate: string;
  status: FollowUpStatus;
  reason: string;
  recommendedAction: string;
  lastVisitDate: string;
  previousPurchasesSummary: string;
  customerNotes: string;
  conversations: FollowUpConversation[];
  assignedToUid: string;
  assignedToName: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CommunicationLog {
  id: string;
  tenantId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  channel: 'whatsapp' | 'sms';
  category: 'follow_up' | 'debt_reminder' | 'check_in' | 'broadcast';
  message: string;
  status: 'sent' | 'logged' | 'failed';
  sentByUid: string;
  createdAt: Timestamp | null;
}

export interface SmsCampaign {
  id: string;
  tenantId: string;
  name: string;
  internalLabel: string;
  messageType: 'transactional' | 'marketing';
  messageBody: string;
  recipientFilter: string;
  recipientCount: number;
  validRecipientCount: number;
  smsPartsPerMsg: number;
  totalSmsParts: number;
  estimatedCost: number;
  deliveredCount: number;
  failedCount: number;
  status: 'draft' | 'scheduled' | 'sent' | 'partial' | 'failed';
  scheduledFor: string;
  errorSummary: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
}

export interface SmsConfig {
  id: string;
  tenantId: string;
  provider: 'nextsms_v2';
  senderId: string;
  costPerPart: number;
  sendingEnabled: boolean;
  usePlatformService: boolean;
  hasToken: boolean;
  accountStatus: string;
  lastBalance: string;
  lastCheckedAt: string;
  updatedAt: Timestamp | null;
}

export interface MessageTemplate {
  id: string;
  tenantId: string;
  name: string;
  category: 'follow_up' | 'debt_reminder' | 'check_in' | 'broadcast';
  body: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TenantSettings {
  id: string;
  tenantId: string;
  whatsappProvider: 'whatsapp_cloud_api' | 'twilio' | 'wa_me_direct';
  whatsappPhoneNumberId: string;
  whatsappBusinessAccountId: string;
  senderDisplayName: string;
  receiptFooter: string;
  defaultTaxRate: number;
  followUpDays: number;
  showOutOfStock?: boolean;
  updatedAt: Timestamp | null;
}

export interface PlatformSettings {
  id: string;
  platformName: string;
  platformLogoUrl: string;
  platformDescription: string;
  primaryColor: string;
  supportPhone: string;
  supportEmail: string;
  website: string;
  mobileMoneyNumber: string;
  mobileMoneyAccountName: string;
  bankAccountNumber: string;
  bankName: string;
  bankAccountName: string;
  defaultReceiptBranding: string;
  platformSmsEnabled: boolean;
  platformSmsSenderId: string;
  platformSmsHasToken: boolean;
  platformSmsBalance: string;
  platformSmsLastCheckedAt: string;
  updatedAt: Timestamp | null;
}

export interface SubscriptionPayment {
  id: string;
  tenantId: string;
  tenantName: string;
  planId: string;
  planName: string;
  amount: number;
  currency: string;
  paymentMethod: ExpensePaymentMethod;
  transactionReference: string;
  proofUrl?: string;
  submittedByUid: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNotes: string;
  reviewedByUid: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actorUid: string;
  actorEmail: string;
  actorName?: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
  createdAt: Timestamp | null;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  tenantName: string;
  submittedByUid: string;
  submittedByEmail: string;
  subject: string;
  message: string;
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'in_progress' | 'resolved';
  adminReply: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PlatformNotification {
  id: string;
  title: string;
  message: string;
  targetTenantId: string;
  severity: 'info' | 'warning' | 'urgent';
  createdBy: string;
  createdAt: Timestamp | null;
}

export type ImportTemplateType =
  | 'sales'
  | 'expenses'
  | 'products'
  | 'payments'
  | 'customers'
  | 'follow_ups'
  | 'debts'
  | 'orders'
  | 'suppliers'
  | 'staff';

export interface ImportBatchSnapshot {
  productId: string;
  prevSellingPrice: number;
  prevBuyingPrice: number;
  prevStockQuantity: number;
  prevCategory: string;
}

export interface ImportBatch {
  id: string;
  tenantId: string;
  templateType: ImportTemplateType;
  fileName: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  createdIds: string[];
  createdCustomerIds: string[];
  createdDebtIds: string[];
  updatedSnapshots: ImportBatchSnapshot[];
  status: 'completed' | 'rolled_back';
  importedByUid: string;
  importedByName: string;
  importedByEmail: string;
  rolledBackAt?: string;
  rolledBackByUid?: string;
  rolledBackByName?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

// =========================================================
// PUBLIC HOMEPAGE CMS, NEWS, TESTIMONIALS & CONTACT INQUIRIES
// =========================================================

export type SiteLanguage = 'sw' | 'en';

export interface SiteServiceItem {
  id: string;
  icon: string;
  titleSw: string;
  titleEn: string;
  descriptionSw: string;
  descriptionEn: string;
}

export interface SiteFaqItem {
  id: string;
  questionSw: string;
  questionEn: string;
  answerSw: string;
  answerEn: string;
}

export interface PublicSiteContent {
  id: string;
  brandTaglineSw: string;
  brandTaglineEn: string;
  heroEyebrowSw: string;
  heroEyebrowEn: string;
  heroHeadingSw: string;
  heroHeadingEn: string;
  heroSubheadingSw: string;
  heroSubheadingEn: string;
  heroTrustStatementSw: string;
  heroTrustStatementEn: string;
  heroImageUrl: string;
  aboutHeadingSw: string;
  aboutHeadingEn: string;
  aboutIntroSw: string;
  aboutIntroEn: string;
  visionSw: string;
  visionEn: string;
  missionSw: string;
  missionEn: string;
  commitmentSw: string;
  commitmentEn: string;
  contactPhone: string;
  contactWhatsapp: string;
  contactEmail: string;
  officeLocation: string;
  workingHours: string;
  facebookUrl: string;
  instagramUrl: string;
  linkedinUrl: string;
  twitterUrl: string;
  youtubeUrl: string;
  customServices?: SiteServiceItem[];
  customFaqs?: SiteFaqItem[];
  updatedAt: Timestamp | null;
}

export type NewsCategory = 'update' | 'feature' | 'announcement' | 'tutorial' | 'business_tip';

export interface PublicNewsArticle {
  id: string;
  titleSw: string;
  titleEn: string;
  summarySw: string;
  summaryEn: string;
  bodySw: string;
  bodyEn: string;
  category: NewsCategory;
  imageUrl: string;
  publishedDate: string;
  authorName: string;
  published: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PublicTestimonial {
  id: string;
  authorName: string;
  roleTitle: string;
  businessName: string;
  location: string;
  quoteSw: string;
  quoteEn: string;
  published: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ContactInquiry {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  businessName: string;
  subject: string;
  message: string;
  language: SiteLanguage;
  status: 'new' | 'reviewed' | 'replied';
  adminNotes: string;
  createdAt: Timestamp | null;
}
