import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'super_admin' | 'shop_owner' | 'shop_staff' | 'customer';
export type BusinessType =
  | 'general_retail'
  | 'supplement_shop'
  | 'fertility_care'
  | 'agro_input'
  | 'pharmacy'
  | 'dispensary'
  | 'clinic'
  | 'dental_clinic'
  | 'hospital'
  | 'pharmacy_clinic'
  | 'pharmacy_dental_clinic'
  | 'hospital_pharmacy';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type BillingCycle = 'monthly' | 'quarterly' | 'semi_annual' | 'annual';
export type StaffRole =
  | 'manager'
  | 'hospital_admin'
  | 'clinic_manager'
  | 'receptionist'
  | 'records_officer'
  | 'nurse'
  | 'doctor'
  | 'specialist_doctor'
  | 'dentist'
  | 'lab_scientist'
  | 'radiology_staff'
  | 'pharmacist'
  | 'pharmacy_assistant'
  | 'salesperson'
  | 'cashier'
  | 'inventory_manager'
  | 'inventory_clerk'
  | 'accountant'
  | 'customer_service'
  | 'insurance_officer'
  | 'ward_manager'
  | 'custom';
export type PaymentMethod = 'cash' | 'mobile_money' | 'bank_transfer' | 'card' | 'credit' | 'insurance' | 'other';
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
export type FollowUpStatus =
  | 'overdue'
  | 'due_today'
  | 'upcoming'
  | 'interested'
  | 'contacted'
  | 'completed'
  | 'no_further_action'
  | 'moved_to_customers';

export type FollowUpActionCode =
  | 'call_customer'
  | 'send_sms'
  | 'send_whatsapp'
  | 'schedule_follow_up'
  | 'send_payment_reminder'
  | 'send_product_info'
  | 'invite_to_shop'
  | 'escalate_to_owner'
  | 'mark_completed'
  | 'no_further_action';
export type SavingsAccount = 'cash' | 'bank_transfer' | 'mobile_money' | 'other';
export type SavingsAccountSlotId = 'account_1' | 'account_2' | 'account_3';
export type SavingsActivityStatus = 'active' | 'matured' | 'completed' | 'overdue';

export interface SavingsAccountConfig {
  id: SavingsAccountSlotId;
  name: string;
  description: string;
}

export const DEFAULT_SAVINGS_ACCOUNTS: SavingsAccountConfig[] = [
  {
    id: 'account_1',
    name: 'Main Savings Account',
    description: 'Primary business savings reserve and legacy savings balance',
  },
  {
    id: 'account_2',
    name: 'Investment & Growth Fund',
    description: 'VICOBA, SACCOs, capital growth, and long-term investment contributions',
  },
  {
    id: 'account_3',
    name: 'Emergency Reserve Account',
    description: 'Operational contingency and short-term emergency savings buffer',
  },
];

export function resolveSavingsAccountId(raw?: string | null): SavingsAccountSlotId {
  if (raw === 'account_1' || raw === 'account_2' || raw === 'account_3') {
    return raw;
  }
  return 'account_1';
}

export function getConfiguredSavingsAccounts(
  configured?: SavingsAccountConfig[] | null
): SavingsAccountConfig[] {
  const byId = new Map<SavingsAccountSlotId, SavingsAccountConfig>();
  if (Array.isArray(configured)) {
    for (const item of configured) {
      if (item && (item.id === 'account_1' || item.id === 'account_2' || item.id === 'account_3')) {
        byId.set(item.id, {
          id: item.id,
          name: (item.name || '').trim() || DEFAULT_SAVINGS_ACCOUNTS.find((d) => d.id === item.id)!.name,
          description: (item.description || '').trim(),
        });
      }
    }
  }
  return DEFAULT_SAVINGS_ACCOUNTS.map((def) => byId.get(def.id) || { ...def });
}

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
    'Antibiotics',
    'Chronic Care',
    'Supplements',
    'Test Kits',
    'Medical Devices',
    'Personal Care',
    'Consumables',
    'Other',
  ],
  dispensary: [
    'Essential Medicines',
    'Prescription Medicine',
    'OTC Medicine',
    'Lab Consumables',
    'Dressings & First Aid',
    'Consultation',
    'Other',
  ],
  clinic: [
    'Consultation',
    'Prescription Medicine',
    'Lab Reagents',
    'Medical Consumables',
    'Procedures',
    'Vaccines',
    'Other',
  ],
  dental_clinic: [
    'Dental Procedures',
    'Dental Materials',
    'Anesthetics',
    'Oral Care Products',
    'Prescription Medicine',
    'Dental X-Ray',
    'Other',
  ],
  hospital: [
    'Prescription Medicine',
    'IV Fluids & Injectables',
    'Surgical Supplies',
    'Lab Reagents',
    'Radiology Consumables',
    'Ward Consumables',
    'Medical Equipment',
    'Other',
  ],
  pharmacy_clinic: [
    'Prescription Medicine',
    'OTC Medicine',
    'Consultation',
    'Lab Consumables',
    'Supplements',
    'Medical Devices',
    'Other',
  ],
  pharmacy_dental_clinic: [
    'Prescription Medicine',
    'OTC Medicine',
    'Dental Materials',
    'Oral Care Products',
    'Dental Procedures',
    'Supplements',
    'Other',
  ],
  hospital_pharmacy: [
    'Prescription Medicine',
    'IV Fluids & Injectables',
    'Surgical Supplies',
    'OTC Medicine',
    'Lab Reagents',
    'Ward Consumables',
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
  general_retail: 'General Business / Retail',
  supplement_shop: 'Supplements & Wellness Shop',
  fertility_care: 'Fertility Care & Supplements',
  agro_input: 'Fertilizer & Agro-Input Shop',
  pharmacy: 'Pharmacy',
  dispensary: 'Dispensary',
  clinic: 'Outpatient Clinic',
  dental_clinic: 'Dental Clinic',
  hospital: 'Hospital (Full Inpatient & OPD)',
  pharmacy_clinic: 'Pharmacy + Clinic',
  pharmacy_dental_clinic: 'Pharmacy + Dental Clinic',
  hospital_pharmacy: 'Hospital + Pharmacy',
};

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  manager: 'Shop / Facility Manager',
  hospital_admin: 'Hospital Administrator',
  clinic_manager: 'Clinic Manager',
  receptionist: 'Receptionist / Front Desk',
  records_officer: 'Medical Records Officer',
  nurse: 'Nurse / Triage Officer',
  doctor: 'Medical Doctor',
  specialist_doctor: 'Specialist Doctor',
  dentist: 'Dentist',
  lab_scientist: 'Laboratory Technician / Scientist',
  radiology_staff: 'Radiology / Imaging Staff',
  pharmacist: 'Pharmacist',
  pharmacy_assistant: 'Pharmacy Assistant',
  salesperson: 'Salesperson',
  cashier: 'Cashier / Billing Clerk',
  inventory_manager: 'Inventory Manager',
  inventory_clerk: 'Inventory / Store Clerk',
  accountant: 'Accountant',
  customer_service: 'Customer Service',
  insurance_officer: 'Insurance Claims Officer',
  ward_manager: 'Ward Manager',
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
  authorizedTenantIds?: string[];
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
  enabledModules?: string[];
  departments?: string[];
  branches?: string[];
  registrationNumber?: string;
  ownerId: string;
  ownerName: string;
  ownerEmail?: string;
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
  nextPaymentDueAt?: Timestamp | null;
  /** Multi-shop operational lifecycle status (defaults to 'active' when omitted for backward compatibility). */
  shopStatus?: 'active' | 'inactive' | 'archived';
  archivedAtIso?: string;
  /** Optional System Admin authorized per-shop subscription discount or custom price override. */
  subscriptionDiscountAmount?: number;
  subscriptionDiscountNote?: string;
  subscriptionPriceOverride?: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StaffPermissions {
  canViewDashboard?: boolean;
  canManageSales: boolean;
  canEditSales?: boolean;
  canManageOrders?: boolean;
  canManageMarketplace?: boolean;
  canManageInventory: boolean;
  canTransferStock?: boolean;
  canViewBuyingCosts?: boolean;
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
  // Healthcare & Clinical Department Permissions
  canManagePatients?: boolean;
  canManageTriage?: boolean;
  canManageConsultations?: boolean;
  canManageLab?: boolean;
  canManageDental?: boolean;
  canManageRadiology?: boolean;
  canManagePrescriptions?: boolean;
  canManageInpatient?: boolean;
  canManageInsurance?: boolean;
  canManageMedicalCatalogue?: boolean;
}

export interface StaffInvite extends StaffPermissions {
  id: string;
  tenantId: string;
  tenantName: string;
  branchName?: string;
  email: string;
  fullName: string;
  role: StaffRole;
  status: 'pending' | 'claimed' | 'revoked';
  expiresAt?: Timestamp | null;
  expiresAtIso?: string;
  claimedByUid?: string;
  claimedByEmail?: string;
  claimedAtIso?: string;
  replacedByInviteId?: string;
  // Pharmacy-only granular role & approval fields (optional)
  pharmacyPermissions?: Record<string, boolean>;
  customRoleId?: string;
  customRoleName?: string;
  autoApproveSales?: boolean;
  phone?: string;
  username?: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StaffInvitePreview {
  code: string;
  tenantId: string;
  tenantName: string;
  branchName?: string;
  role: StaffRole;
  status: 'pending' | 'claimed' | 'revoked' | 'expired';
  expiresAtIso?: string;
  emailRestricted: boolean;
  maskedEmail?: string;
  valid: boolean;
  reason?: string;
}

export interface Employee extends StaffPermissions {
  id: string;
  tenantId: string;
  userId: string;
  inviteId: string;
  email: string;
  fullName: string;
  role: StaffRole;
  branchName?: string;
  isActive: boolean;
  // Pharmacy-only staff management & granular permissions fields (optional)
  pharmacyPermissions?: Record<string, boolean>;
  customRoleId?: string;
  customRoleName?: string;
  autoApproveSales?: boolean;
  phone?: string;
  username?: string;
  status?: 'active' | 'inactive' | 'suspended';
  suspendedReason?: string;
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
  intendedUse?: string;
  dosageInfo?: string;
  precautions?: string;
  imageUrl?: string;
  /** Note: For non-admin staff, authoritative buying price lives in /productCosts (admin-only). */
  purchasePrice: number;
  sellingPrice: number;
  stockQuantity: number;
  lowStockThreshold: number;
  expiryDate: string;
  batchNumber?: string;
  manufacturer?: string;
  barcode?: string;
  storageRequirements?: string;
  supplierName?: string;
  unit: string;
  isPublic: boolean;
  isVisible?: boolean;
  isMapped?: boolean;
  mappedCatalogCode?: string;
  requiresPrescription?: boolean;
  hideWhenOutOfStock?: boolean;
  showOutOfStock?: boolean;
  /** Supplement Shop configurable follow-up reminder schedule defaults (optional). */
  defaultFollowUpIntervalDays?: number;
  defaultFollowUpDays?: number[];
  defaultFollowUpRecurring?: boolean;
  followUpInstructions?: string;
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
  intendedUse?: string;
  dosageInfo?: string;
  precautions?: string;
  imageUrl: string;
  sellingPrice: number;
  currency: string;
  isAvailable: boolean;
  availableStock?: number;
  requiresPrescription: boolean;
  unit: string;
  updatedAt: Timestamp | null;
}

export type StockMovementType =
  | 'in'
  | 'out'
  | 'adjustment'
  | 'sale'
  | 'return'
  | 'transfer_in'
  | 'transfer_out'
  | 'stock_take'
  | 'loss'
  | 'damage'
  | 'expiry';

export interface StockMovement {
  id: string;
  tenantId: string;
  productId: string;
  productName: string;
  type: StockMovementType;
  quantityChange: number;
  previousStock: number;
  newStock: number;
  reason: string;
  batchNumber?: string;
  expiryDate?: string;
  unitCost?: number;
  referenceId?: string;
  destinationShop?: string;
  performedBy: string;
  performedByName: string;
  createdAt: Timestamp | null;
}

export interface StockTransferItem {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  batchNumber?: string;
  expiryDate?: string;
}

export interface StockTransfer {
  id: string;
  tenantId: string;
  transferNumber: string;
  direction: 'outgoing' | 'incoming';
  sourceLocation: string;
  destinationLocation: string;
  sourceTenantId?: string;
  destinationTenantId?: string;
  linkedTransferId?: string;
  items: StockTransferItem[];
  status: 'pending' | 'approved' | 'completed' | 'rejected' | 'cancelled';
  notes: string;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAtIso?: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StockTakeItem {
  productId: string;
  productName: string;
  sku: string;
  systemQty: number;
  countedQty: number;
  varianceQty: number;
  unitPrice: number;
  varianceValue: number;
}

export interface StockTake {
  id: string;
  tenantId: string;
  referenceNumber: string;
  takeDate: string;
  items: StockTakeItem[];
  totalItemsCounted: number;
  totalVarianceQty: number;
  totalVarianceValue?: number;
  status: 'draft' | 'completed';
  notes: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PreOrderItem {
  id: string;
  tenantId: string;
  productId?: string;
  medicineName: string;
  genericName?: string;
  strength?: string;
  requestedQty: number;
  estimatedPrice?: number;
  depositPaid?: number;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  expectedDate?: string;
  status: 'pending' | 'ordered' | 'arrived' | 'notified' | 'fulfilled' | 'cancelled';
  notes: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PettyCashEntry {
  id: string;
  tenantId: string;
  entryType: 'top_up' | 'disbursement' | 'return';
  title: string;
  category: string;
  amount: number;
  entryDate: string;
  receiptRef?: string;
  notes: string;
  status: 'active' | 'voided';
  recordedByUid: string;
  recordedByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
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
  /** Customer's preferred messaging language for dosage & follow-up communications. */
  preferredLanguage?: 'sw' | 'en';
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

export type VatMode = 'none' | 'exclusive' | 'inclusive';

export interface SaleReceiptVersion {
  version: number;
  receiptNumber: string;
  status: 'current' | 'superseded';
  issuedAtIso: string;
  issuedByUid: string;
  issuedByName: string;
  editReason?: string;
  customerName: string;
  customerPhone?: string;
  items: LineItem[];
  itemsDescription?: string;
  subtotal: number;
  discount: number;
  vatEnabled?: boolean;
  vatMode?: VatMode;
  vatRate?: number;
  vatAmount?: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentMethod: PaymentMethod;
  statusAtIssue: SaleStatus;
  notes?: string;
}

export interface Sale {
  id: string;
  tenantId: string;
  receiptNumber: string;
  /** Immutable reference to the original v1 receipt number when revised. */
  originalReceiptNumber?: string;
  /** Current receipt version (1 for original, increments on each authorized edit). */
  receiptVersion?: number;
  /** Versioned snapshots; prior versions are marked 'superseded', latest is 'current'. */
  receiptVersions?: SaleReceiptVersion[];
  orderId?: string;
  invoiceId?: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  customerLocation?: string;
  items: LineItem[];
  /** Preserves original comma-separated aggregate description for historical imports when line breakdown is unavailable. */
  itemsDescription?: string;
  subtotal: number;
  discount: number;
  vatEnabled?: boolean;
  vatMode?: VatMode;
  vatRate?: number;
  vatAmount?: number;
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
  lastEditedBy?: string;
  lastEditedByUid?: string;
  lastEditedAtIso?: string;
  lastEditedReason?: string;
  sourceRecordId?: string;
  reviewFlags?: string[];
  // Pharmacy-only Sales Approval Workflow, Returns & Office POS fields (optional)
  approvalStatus?: 'pending_approval' | 'approved' | 'rejected' | 'cancelled';
  approvalRequired?: boolean;
  stockDeducted?: boolean;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAtIso?: string;
  rejectedByUid?: string;
  rejectedByName?: string;
  rejectedAtIso?: string;
  rejectionReason?: string;
  correctionNote?: string;
  reviewNotes?: string;
  refundAmount?: number;
  refundReason?: string;
  refundedAtIso?: string;
  refundedByUid?: string;
  posOperatorId?: string;
  posOperatorName?: string;
  officePosMode?: boolean;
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
  itemCosts: Array<{
    productId: string;
    productName?: string;
    unitCost: number;
    qty: number;
    totalCost: number;
    costMissing?: boolean;
  }>;
  costStatus?: 'complete' | 'partial' | 'missing';
  missingCostItemCount?: number;
  lastCostEditedBy?: string;
  lastCostEditedByUid?: string;
  lastCostEditedAtIso?: string;
  lastCostEditReason?: string;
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

export type PaymentPurpose =
  | 'current_sale'
  | 'previous_debt'
  | 'advance_payment'
  | 'partial_payment'
  | 'adjustment'
  | 'reversal';

export interface DebtPayment {
  id: string;
  tenantId: string;
  debtId: string;
  saleId?: string;
  invoiceId?: string;
  customerId: string;
  customerName: string;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  reference: string;
  paidDate?: string;
  source?: 'debt_repayment' | 'sale_payment' | 'advance_payment' | 'imported';
  purpose?: PaymentPurpose;
  notes?: string;
  status?: 'active' | 'reversed';
  sourceRecordId?: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt: Timestamp | null;
}

export interface ExpenseCategory {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  isActive: boolean;
  isSystem?: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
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
  savingsAccountId?: SavingsAccountSlotId;
  savingsAccountName?: string;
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
  savingsAccountId?: SavingsAccountSlotId;
  savingsAccountName?: string;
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
  scheduledTime?: string;
  status: FollowUpStatus;
  reason: string;
  recommendedAction: string;
  recommendedActionCode?: FollowUpActionCode;
  legacyRecommendedAction?: string;
  lastVisitDate: string;
  previousPurchasesSummary: string;
  customerNotes: string;
  conversations: FollowUpConversation[];
  assignedToUid: string;
  assignedToName: string;
  completedByUid?: string;
  completedByName?: string;
  completedAtIso?: string;
  escalatedToOwnerAt?: string;
  escalatedByName?: string;
  escalationNotes?: string;
  closedReason?: string;
  movedToCustomerAt?: string;
  movedToCustomerByName?: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type MessageTemplateCategory =
  | 'patient_follow_up'
  | 'dosage_day_10'
  | 'dosage_day_20'
  | 'dosage_day_30'
  | 'registered_non_purchaser'
  | 'thank_you'
  | 'payment_received'
  | 'debt_reminder'
  | 'outstanding_balance'
  | 'proforma_invoice'
  | 'invoice'
  | 'sales_receipt'
  | 'order_confirmation'
  | 'order_status_update'
  | 'subscription_expiry'
  | 'subscription_confirmed'
  | 'general'
  | 'promotional'
  | 'follow_up'
  | 'check_in'
  | 'broadcast';

export interface CommunicationLog {
  id: string;
  tenantId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  channel: 'whatsapp' | 'sms';
  category: MessageTemplateCategory;
  message: string;
  status: 'pending' | 'processing' | 'submitted' | 'delivered' | 'sent' | 'logged' | 'failed' | 'rejected';
  senderId?: string;
  providerMessageId?: string;
  providerResponse?: string;
  sentByUid: string;
  approvedByName?: string;
  deliveryError?: string;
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
  status: 'draft' | 'scheduled' | 'submitted' | 'sent' | 'partial' | 'failed';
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
  category: MessageTemplateCategory;
  body: string;
  bodySw?: string;
  bodyEn?: string;
  isActive?: boolean;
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
  hiddenExpenseCategories?: string[];
  savingsAccounts?: SavingsAccountConfig[];
  // Pharmacy-only workflow, roles & Office POS settings (optional)
  pharmacyApprovalSettings?: {
    mode: 'all_employees' | 'selected_roles' | 'selected_employees';
    approvalRequiredRoles: string[];
    autoApprovedEmployeeIds: string[];
    allowSelfApproval?: boolean;
  };
  pharmacyCustomRoles?: Array<{
    id: string;
    name: string;
    description: string;
    baseRole: StaffRole;
    requiresSaleApproval: boolean;
    permissions: Record<string, boolean>;
    isSystemPreset?: boolean;
    updatedAtIso?: string;
  }>;
  pharmacyOfficePosEnabled?: boolean;
  pharmacyOfficePosUpdatedAt?: string;
  /** Supplement Shop automatic dosage reminder delivery mode (Mode A: automatic, Mode B: admin_approval). */
  dosageReminderMode?: 'admin_approval' | 'automatic';
  dosageDefaultLanguage?: 'sw' | 'en';
  /** Individual Shop AI Business Knowledge & Training Instructions (strictly per-tenant). */
  aiKnowledge?: ShopAiKnowledge;
  updatedAt: Timestamp | null;
}

export interface ShopAiKnowledge {
  businessDescription: string;
  productsAndCategories: string;
  operatingProcedures: string;
  customerServiceGuidelines: string;
  pricingPolicies: string;
  salesProcedures: string;
  stockManagementProcedures: string;
  staffResponsibilities: string;
  faqs: string;
  customInstructions: string;
  preferredLanguage: 'en' | 'sw' | 'bilingual';
  additionalInfo: string;
  updatedAtIso?: string;
  updatedByEmail?: string;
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
  /** Optional multi-shop combined payment tracking fields (additive, backward compatible). */
  paymentScope?: 'single_shop' | 'combined_multi_shop';
  combinedBatchId?: string;
  combinedTotalAmount?: number;
  combinedShopCount?: number;
  discountAmount?: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type SubscriptionHistoryActionType =
  | 'payment_approval'
  | 'date_adjustment'
  | 'extension'
  | 'shortening'
  | 'status_change'
  | 'package_change';

export interface SubscriptionHistoryEntry {
  id: string;
  tenantId: string;
  tenantName: string;
  actionType: SubscriptionHistoryActionType;
  previousPlanId: string;
  previousPlanName: string;
  newPlanId: string;
  newPlanName: string;
  previousStatus: SubscriptionStatus;
  newStatus: SubscriptionStatus;
  previousStartAt: Timestamp | null;
  previousExpiresAt: Timestamp | null;
  previousNextPaymentDueAt?: Timestamp | null;
  newStartAt: Timestamp | null;
  newExpiresAt: Timestamp | null;
  newNextPaymentDueAt: Timestamp | null;
  durationDays: number;
  paymentId?: string;
  transactionReference?: string;
  adminUid: string;
  adminEmail: string;
  adminName: string;
  reason: string;
  createdAt: Timestamp | null;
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

export type SupportTicketCategory =
  | 'question'
  | 'complaint'
  | 'suggestion'
  | 'technical_issue'
  | 'billing'
  | 'other';

export interface SupportTicket {
  id: string;
  tenantId: string;
  tenantName: string;
  submittedByUid: string;
  submittedByEmail: string;
  category?: SupportTicketCategory;
  subject: string;
  message: string;
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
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

// =========================================================
// PATIENT DOSAGE FOLLOW-UPS, 72H NON-PURCHASERS, BILLING, ADS, SUPPORT & BACKUPS
// =========================================================

export type DosageMilestoneKey = 'day_10' | 'day_20' | 'day_30';
export type DosageMilestoneStatus = 'pending' | 'approved_sent' | 'cancelled' | 'dismissed' | 'failed';
export type FollowUpDeliveryStatus =
  | 'sent'
  | 'logged'
  | 'manual_wa_link'
  | 'provider_not_configured'
  | 'failed'
  | 'pending';

export type FollowUpLanguage = 'sw' | 'en';

export type DosageScheduleType = 'milestones_10_20_30' | 'custom_interval' | 'custom_days';

export type DosagePlanStatus = 'active' | 'paused' | 'completed' | 'cancelled';

export type DosageReminderEventStatus =
  | 'upcoming'
  | 'due_today'
  | 'overdue'
  | 'pending_approval'
  | 'approved_sent'
  | 'completed'
  | 'paused'
  | 'cancelled'
  | 'failed';

export interface DosageReminderEvent {
  eventKey: string;
  cycleNumber: number;
  dayOffset: number;
  label: string;
  dueDate: string;
  status: DosageReminderEventStatus;
  language: FollowUpLanguage;
  messageBody: string;
  channel?: 'whatsapp' | 'sms' | 'call';
  autoSent?: boolean;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAt?: string;
  sentAt?: string;
  deliveryStatus?: FollowUpDeliveryStatus;
  deliveryError?: string;
}

export interface DosageMilestone {
  day: 10 | 20 | 30;
  dueDate: string;
  status: DosageMilestoneStatus;
  messageBody: string;
  language?: FollowUpLanguage;
  channel?: 'whatsapp' | 'sms' | 'call';
  autoSent?: boolean;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAt?: string;
  sentAt?: string;
  deliveryStatus?: FollowUpDeliveryStatus;
  deliveryError?: string;
}

export interface DosageFollowUp {
  id: string;
  tenantId: string;
  customerId: string;
  patientName: string;
  phone: string;
  productId?: string;
  productName: string;
  /** First date the patient started taking the medicine/supplement (mirrored with firstMedicineDate). */
  dosageDate: string;
  firstMedicineDate?: string;
  preferredLanguage?: FollowUpLanguage;
  scheduleType?: DosageScheduleType;
  intervalDays?: number;
  customMilestoneDays?: number[];
  recurring?: boolean;
  maxCycles?: number;
  currentCycle?: number;
  planStatus?: DosagePlanStatus;
  scheduleApproved?: boolean;
  scheduleApprovedByUid?: string;
  scheduleApprovedByName?: string;
  scheduleApprovedAtIso?: string;
  reminders?: DosageReminderEvent[];
  notes: string;
  responsibleStaffUid: string;
  responsibleStaffName: string;
  consentGiven: boolean;
  preferredChannel: 'whatsapp' | 'sms' | 'call';
  milestones: Record<DosageMilestoneKey, DosageMilestone>;
  movedToCustomerAt?: string;
  movedToCustomerByName?: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface NoPurchaseFollowUp {
  id: string;
  tenantId: string;
  customerId: string;
  customerName: string;
  phone: string;
  registeredAt: string;
  dueAt: string;
  status: 'pending' | 'approved_sent' | 'dismissed' | 'auto_closed_purchased';
  messageBody: string;
  channel: 'whatsapp' | 'sms';
  approvedByUid?: string;
  approvedByName?: string;
  handledAt?: string;
  deliveryStatus?: FollowUpDeliveryStatus;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type BillingDocType = 'proforma' | 'invoice' | 'receipt';
export type BillingDocStatus = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled';

export interface BillingDocumentPayment {
  amount: number;
  method: PaymentMethod;
  reference: string;
  paidDate: string;
  recordedBy: string;
  purpose?: PaymentPurpose;
}

export interface BillingDocument {
  id: string;
  tenantId: string;
  docType: BillingDocType;
  docNumber: string;
  linkedProformaId?: string;
  linkedInvoiceId?: string;
  linkedSaleId?: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  items: LineItem[];
  subtotal: number;
  discount: number;
  vatEnabled: boolean;
  vatMode: VatMode;
  vatRate: number;
  vatAmount: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  status: BillingDocStatus;
  issueDate: string;
  dueDate: string;
  validUntil: string;
  paymentInstructions: string;
  payments: BillingDocumentPayment[];
  notes: string;
  isTraFiscal: false;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type LoginAdMediaType = 'image' | 'video';
export type LoginAdAnimation = 'fade' | 'slide' | 'zoom' | 'ken_burns' | 'slide_fade' | 'pulse_glow';

export interface LoginAd {
  id: string;
  advertiserName: string;
  campaignTitle: string;
  tagline: string;
  mediaType: LoginAdMediaType;
  mediaUrl: string;
  animationStyle: LoginAdAnimation;
  ctaText: string;
  ctaUrl: string;
  paymentAmount: number;
  currency: string;
  paymentStatus: 'paid' | 'pending' | 'unpaid';
  approvalStatus: 'approved' | 'pending' | 'rejected';
  isActive: boolean;
  priority: number;
  startDate: string;
  expiryDate: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SupportAccessLog {
  id: string;
  superAdminUid: string;
  superAdminEmail: string;
  superAdminName?: string;
  tenantId: string;
  tenantName: string;
  reason: string;
  restrictedInvestigation: boolean;
  ownerNotified: boolean;
  authMechanism?: 'verified_super_admin_session' | 'legacy';
  startedAt: Timestamp | null;
  endedAt?: Timestamp | null;
  actionsSummary: string;
  actionsPerformed?: string[];
  actionCount?: number;
}

export type PlatformCommChannel = 'sms' | 'in_app' | 'both';

export type PlatformCommRecipientMethod =
  | 'paste_phones'
  | 'shop_owners'
  | 'customers'
  | 'specific_shops'
  | 'staff_members'
  | 'all_users'
  | 'custom_selection';

export type PlatformCommTemplateCategory =
  | 'system_maintenance'
  | 'new_features'
  | 'subscription_renewal'
  | 'new_year_greetings'
  | 'holiday_greetings'
  | 'important_notice'
  | 'thank_you'
  | 'promotional'
  | 'general_custom';

export type PlatformCommDeliveryStatus =
  | 'sent'
  | 'accepted'
  | 'delivered'
  | 'partial'
  | 'failed'
  | 'pending';

export type PlatformCommRecipientDeliveryStatus =
  | 'accepted'
  | 'delivered'
  | 'pending'
  | 'rejected'
  | 'failed';

export type SmsFailureCategory =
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

export interface PlatformCommRecipientLog {
  id: string;
  logId: string;
  recipientName: string;
  phone: string;
  normalizedPhone: string;
  tenantId: string;
  tenantName: string;
  role: string;
  channel: 'sms';
  status: PlatformCommRecipientDeliveryStatus;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PlatformCommTemplate {
  id: string;
  name: string;
  category: PlatformCommTemplateCategory;
  language: 'en' | 'sw' | 'bilingual';
  title: string;
  body: string;
  isDefault?: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PlatformCommRecipient {
  key: string;
  name: string;
  phone: string;
  normalizedPhone: string;
  email?: string;
  role: 'shop_owner' | 'staff' | 'customer' | 'external' | 'user';
  tenantId?: string;
  tenantName?: string;
  uid?: string;
  groupLabel?: string;
}

export interface PlatformCommLog {
  id: string;
  title: string;
  message: string;
  templateId?: string;
  templateName?: string;
  channel: PlatformCommChannel;
  recipientMethod: PlatformCommRecipientMethod;
  recipientMethodLabel: string;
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
  idempotencyKey?: string;
  estimatedSmsSegments: number;
  status: PlatformCommDeliveryStatus;
  senderUid: string;
  senderEmail: string;
  senderName: string;
  targetTenantIds: string[];
  recipientSamples: string[];
  errorSummary?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface BackupManifestEntry {
  id: string;
  scope: 'full' | 'tenant';
  tenantId: string;
  tenantName: string;
  createdAt: string;
  trigger: 'manual' | 'scheduled';
  fileName: string;
  sizeBytes: number;
  sha256: string;
  encrypted: boolean;
  collectionsCount: number;
  documentsCount: number;
  status: 'completed' | 'failed';
}

// =========================================================
// HEALTHCARE, PHARMACY, CLINIC, LAB, DENTAL, RADIOLOGY, HOSPITAL & INSURANCE ERP TYPES
// =========================================================

export type GenderType = 'male' | 'female' | 'other';

export interface PatientRecord {
  id: string;
  tenantId: string;
  patientNumber: string; // e.g. PAT-2026-0001
  fullName: string;
  photoUrl?: string;
  dateOfBirth: string;
  sex: GenderType;
  phone: string;
  altPhone?: string;
  email?: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  nextOfKinName?: string;
  nextOfKinRelation?: string;
  bloodGroup?: string;
  allergies: string;
  chronicConditions: string;
  medicalHistory: string;
  insurerId?: string;
  insurerName?: string;
  insuranceMembershipNo?: string;
  insuranceMemberType?: 'principal' | 'dependant';
  insuranceValidUntil?: string;
  insuranceCoverageCategory?: string;
  insuranceVerificationStatus?: 'unverified' | 'verified' | 'expired' | 'rejected';
  linkedUserUid?: string; // Authenticated patient portal binding
  registrationDate: string;
  isDemo?: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type AppointmentStatus =
  | 'scheduled'
  | 'waiting'
  | 'triaged'
  | 'in_consultation'
  | 'completed'
  | 'missed'
  | 'rescheduled'
  | 'cancelled';

export interface AppointmentQueueItem {
  id: string;
  tenantId: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  patientPhone: string;
  department: string; // Consultation, Dental, Laboratory, Pharmacy, Antenatal, etc.
  doctorUid?: string;
  doctorName?: string;
  visitType: 'appointment' | 'walk_in' | 'follow_up' | 'emergency';
  queueNumber: string; // e.g. Q-001
  appointmentDate: string;
  appointmentTime: string;
  reason: string;
  status: AppointmentStatus;
  priority: 'normal' | 'urgent' | 'emergency';
  smsReminderSent?: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TriageVitalsRecord {
  id: string;
  tenantId: string;
  patientId: string;
  patientName: string;
  appointmentId?: string;
  weightKg: number;
  heightCm: number;
  bmi: number;
  bpSystolic: number;
  bpDiastolic: number;
  temperatureC: number;
  pulseBpm: number;
  respiratoryRate: number;
  spo2Percent: number;
  bloodGlucoseMmol?: number;
  chiefComplaints: string;
  allergiesVerified: string;
  criticalFlags: string[];
  notes: string;
  recordedByUid: string;
  recordedByName: string;
  recordedAtIso: string;
  createdAt: Timestamp | null;
}

export interface ClinicalAmendment {
  amendedAtIso: string;
  amendedByUid: string;
  amendedByName: string;
  reason: string;
  note: string;
}

export interface ClinicalConsultation {
  id: string;
  tenantId: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  appointmentId?: string;
  triageId?: string;
  department: string;
  doctorUid: string;
  doctorName: string;
  chiefComplaint: string;
  historyOfPresentIllness: string;
  examinationFindings: string;
  diagnosis: string;
  icdCode?: string;
  treatmentPlan: string;
  followUpDate?: string;
  referralNotes?: string;
  referredTo?: string;
  status: 'draft' | 'finalized';
  finalizedAtIso?: string;
  amendments: ClinicalAmendment[];
  consultationFee: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PrescriptionItem {
  productId: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string;
  quantityPrescribed: number;
  quantityDispensed: number;
  unitPrice: number;
  batchNumber?: string;
  expiryDate?: string;
}

export interface PrescriptionModificationLog {
  modifiedAtIso: string;
  modifiedByUid: string;
  modifiedByName: string;
  reason: string;
  summary: string;
}

export interface PrescriptionRecord {
  id: string;
  tenantId: string;
  prescriptionNumber: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  patientPhone: string;
  consultationId?: string;
  prescribedByUid: string;
  prescribedByName: string;
  department: string;
  items: PrescriptionItem[];
  status: 'pending' | 'verified' | 'partially_dispensed' | 'dispensed' | 'cancelled';
  dispensedByUid?: string;
  dispensedByName?: string;
  dispensedAtIso?: string;
  linkedSaleId?: string;
  totalAmount: number;
  notes: string;
  modifications: PrescriptionModificationLog[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface LabTestDefinition {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  category: string; // Hematology, Biochemistry, Microbiology, Parasitology, Serology, Urinalysis
  sampleType: string; // Blood, Urine, Stool, Swab, Sputum
  preparationInstructions: string;
  referenceRange: string;
  unit: string;
  price: number;
  turnaroundHours: number;
  isActive: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type LabOrderStatus =
  | 'requested'
  | 'sample_collected'
  | 'in_progress'
  | 'results_entered'
  | 'verified'
  | 'rejected';

export interface LabOrder {
  id: string;
  tenantId: string;
  orderNumber: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  consultationId?: string;
  testId: string;
  testCode: string;
  testName: string;
  sampleType: string;
  referenceRange: string;
  unit: string;
  price: number;
  status: LabOrderStatus;
  priority: 'routine' | 'urgent' | 'stat';
  requestedByUid: string;
  requestedByName: string;
  sampleCollectedBy?: string;
  sampleCollectedAtIso?: string;
  rejectionReason?: string;
  resultValue: string;
  resultInterpretation: string;
  isCriticalResult: boolean;
  enteredByUid?: string;
  enteredByName?: string;
  enteredAtIso?: string;
  verifiedByUid?: string;
  verifiedByName?: string;
  verifiedAtIso?: string;
  billingStatus: 'unbilled' | 'billed' | 'paid' | 'insurance_claimed';
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type DentalToothCondition =
  | 'healthy'
  | 'caries'
  | 'filled'
  | 'crown'
  | 'root_canal'
  | 'missing'
  | 'extraction_needed'
  | 'fracture'
  | 'implant';

export interface DentalToothEntry {
  toothNumber: number; // FDI notation 11-18, 21-28, 31-38, 41-48
  condition: DentalToothCondition;
  notes: string;
  procedureDone?: string;
  updatedAtIso: string;
}

export interface DentalRecord {
  id: string;
  tenantId: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  dentistUid: string;
  dentistName: string;
  visitDate: string;
  toothChart: DentalToothEntry[];
  diagnosis: string;
  procedureName: string;
  procedurePrice: number;
  treatmentPlan: string;
  prescriptionSummary: string;
  followUpDate?: string;
  billingStatus: 'unbilled' | 'billed' | 'paid' | 'insurance_claimed';
  notes: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type RadiologyStatus = 'requested' | 'scheduled' | 'in_progress' | 'reported' | 'verified' | 'cancelled';

export interface RadiologyOrder {
  id: string;
  tenantId: string;
  orderNumber: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  consultationId?: string;
  modality: 'X-Ray' | 'Ultrasound' | 'CT Scan' | 'MRI' | 'ECG' | 'Dental X-Ray' | 'Other';
  studyName: string;
  clinicalIndication: string;
  price: number;
  status: RadiologyStatus;
  scheduledFor?: string;
  requestedByUid: string;
  requestedByName: string;
  findings: string;
  impression: string;
  attachmentUrl?: string;
  reportedByUid?: string;
  reportedByName?: string;
  verifiedByUid?: string;
  verifiedByName?: string;
  verifiedAtIso?: string;
  billingStatus: 'unbilled' | 'billed' | 'paid' | 'insurance_claimed';
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface HospitalWard {
  id: string;
  tenantId: string;
  name: string;
  wardType: 'general' | 'private' | 'maternity' | 'pediatric' | 'icu' | 'surgical' | 'emergency';
  department: string;
  dailyBedRate: number;
  capacity: number;
  isActive: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type BedStatus = 'available' | 'occupied' | 'reserved' | 'cleaning' | 'maintenance';

export interface HospitalBed {
  id: string;
  tenantId: string;
  wardId: string;
  wardName: string;
  bedNumber: string;
  roomNumber: string;
  dailyRate: number;
  status: BedStatus;
  currentAdmissionId: string;
  currentPatientId: string;
  currentPatientName: string;
  updatedAt: Timestamp | null;
}

export interface InpatientChargeItem {
  id: string;
  date: string;
  department: 'Bed & Ward' | 'Consultation' | 'Laboratory' | 'Radiology' | 'Pharmacy' | 'Procedure' | 'Nursing';
  description: string;
  qty: number;
  unitPrice: number;
  total: number;
  recordedByName: string;
}

export interface InpatientAdmission {
  id: string;
  tenantId: string;
  admissionNumber: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  admittingDoctorUid: string;
  admittingDoctorName: string;
  department: string;
  wardId: string;
  wardName: string;
  bedId: string;
  bedNumber: string;
  admissionDate: string;
  admissionReason: string;
  initialDiagnosis: string;
  status: 'admitted' | 'transferred' | 'clinically_discharged' | 'discharged';
  charges: InpatientChargeItem[];
  totalCharges: number;
  amountPaid: number;
  insuranceCovered: number;
  balanceDue: number;
  // Clinical discharge tracked strictly SEPARATELY from financial clearance!
  clinicalDischargeAuthorized: boolean;
  clinicalDischargeByName?: string;
  clinicalDischargeAtIso?: string;
  dischargeSummary?: string;
  dischargeMedications?: string;
  dischargeFollowUpDate?: string;
  financialCleared: boolean;
  financialClearedByName?: string;
  financialClearedAtIso?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface NursingCareNote {
  id: string;
  tenantId: string;
  admissionId: string;
  patientId: string;
  patientName: string;
  noteType: 'vitals' | 'observation' | 'medication_admin' | 'fluid_io' | 'care_plan' | 'shift_handover';
  shift: 'morning' | 'afternoon' | 'night';
  summary: string;
  medicationGiven?: string;
  dosageGiven?: string;
  fluidIntakeMl?: number;
  fluidOutputMl?: number;
  vitalsSnapshot?: string;
  nurseUid: string;
  nurseName: string;
  recordedAtIso: string;
  createdAt: Timestamp | null;
}

export interface InsuranceProvider {
  id: string;
  tenantId: string;
  name: string; // e.g. NHIF, Jubilee, AAR, Strategis, Resolution, Corporate Scheme
  schemeType: 'nhif' | 'private' | 'corporate' | 'community';
  defaultCoveragePercent: number; // e.g. 80 or 100
  defaultCopayPercent: number; // e.g. 20 or 0
  annualLimit: number;
  excludedCategories: string[];
  requiresPreAuth: boolean;
  contactPhone: string;
  contactEmail: string;
  notes: string;
  isActive: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type InsuranceClaimStatus =
  | 'draft'
  | 'pending_review'
  | 'submitted'
  | 'approved'
  | 'partially_approved'
  | 'rejected'
  | 'paid';

export interface InsuranceClaim {
  id: string;
  tenantId: string;
  claimNumber: string;
  insurerId: string;
  insurerName: string;
  patientId: string;
  patientNumber: string;
  patientName: string;
  membershipNumber: string;
  memberType: 'principal' | 'dependant';
  verificationStatus: 'unverified' | 'verified' | 'expired' | 'rejected';
  serviceDate: string;
  department: string;
  servicesSummary: string;
  totalServiceCost: number;
  insurerCoveredAmount: number;
  patientCopayment: number;
  nonCoveredCharges: number;
  amountPaidByPatient: number;
  amountClaimedFromInsurer: number;
  approvedAmount: number;
  amountPaidByInsurer: number;
  outstandingInsurerBalance: number;
  status: InsuranceClaimStatus;
  rejectionReason?: string;
  submissionReference?: string;
  notes: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface MedicalServiceItem {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  department: 'Consultation' | 'Laboratory' | 'Dental' | 'Radiology' | 'Inpatient' | 'Pharmacy' | 'Procedure' | 'Other';
  cashPrice: number;
  insuranceTariffPrice: number;
  isInsuranceCovered: boolean;
  description: string;
  isActive: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PharmacyPurchaseOrder {
  id: string;
  tenantId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  orderDate: string;
  expectedDate: string;
  receivedDate?: string;
  status: 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';
  items: Array<{
    productId: string;
    productName: string;
    batchNumber: string;
    expiryDate: string;
    qtyOrdered: number;
    qtyReceived: number;
    unitCost: number;
    totalCost: number;
  }>;
  totalAmount: number;
  notes: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PatientAccessLog {
  id: string;
  tenantId: string;
  patientId: string;
  patientName: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: 'VIEW_EMR' | 'CREATE_PATIENT' | 'UPDATE_PATIENT' | 'CREATE_CONSULTATION' | 'AMEND_CONSULTATION' | 'VIEW_LAB' | 'DISPENSE_RX' | 'ADMIT_PATIENT' | 'DISCHARGE_PATIENT';
  details: string;
  createdAt: Timestamp | null;
}

export type OwnershipTransferStatus =
  | 'invited'
  | 'accepted_by_recipient'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export type OwnershipTransferMethod = 'direct_admin' | 'invitation' | 'owner_request';

export interface OwnershipTransferRequest {
  id: string;
  transferMethod?: OwnershipTransferMethod;
  inviteCode?: string;
  inviteeEmail?: string;
  inviteePhone?: string;
  initiatedByUid?: string;
  initiatedByEmail?: string;
  acceptedAtIso?: string;
  requestedShopName: string;
  normalizedShopName: string;
  matchedTenantId?: string;
  matchedTenantName?: string;
  currentOwnerInfo?: string;
  previousOwnerUid?: string;
  previousOwnerEmail?: string;
  previousOwnerName?: string;
  requestedByUid: string;
  requestedByEmail: string;
  requestedByEmailVerified: boolean;
  requestedFullName: string;
  contactPhone: string;
  reason?: string;
  supportingInfo?: string;
  notes?: string;
  status: OwnershipTransferStatus;
  rejectionReason?: string;
  approvedByUid?: string;
  approvedByEmail?: string;
  reviewedAtIso?: string;
  transferredAtIso?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}



