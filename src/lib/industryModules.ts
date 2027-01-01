import type { BusinessType, StaffPermissions, StaffRole, Tenant } from '../types/erp';

export type HealthcareModuleKey =
  | 'pharmacy_dispensing'
  | 'patients_clinic'
  | 'laboratory'
  | 'dental_clinic'
  | 'radiology'
  | 'inpatient_hospital'
  | 'insurance_claims'
  | 'medical_catalogue';

export interface IndustryProfile {
  type: BusinessType;
  label: string;
  shortTag: string;
  description: string;
  isHealthcare: boolean;
  defaultModules: HealthcareModuleKey[];
  defaultDepartments: string[];
}

export const INDUSTRY_PROFILES: Record<BusinessType, IndustryProfile> = {
  general_retail: {
    type: 'general_retail',
    label: 'General Business / Retail',
    shortTag: 'Retail',
    description: 'Sales POS, inventory, expenses, customers, debts, suppliers, invoices & reports.',
    isHealthcare: false,
    defaultModules: [],
    defaultDepartments: ['Sales', 'Inventory', 'Finance', 'Administration'],
  },
  supplement_shop: {
    type: 'supplement_shop',
    label: 'Supplements & Wellness Shop',
    shortTag: 'Supplements',
    description: 'Supplements sales, dosage follow-ups, marketplace storefront, inventory & CRM.',
    isHealthcare: false,
    defaultModules: [],
    defaultDepartments: ['Sales', 'Customer Care', 'Inventory', 'Finance'],
  },
  fertility_care: {
    type: 'fertility_care',
    label: 'Fertility Care & Supplements',
    shortTag: 'Fertility Care',
    description: 'Fertility supplements & care ERP with dosage follow-ups, debts, invoices & storefront.',
    isHealthcare: false,
    defaultModules: [],
    defaultDepartments: ['Sales', 'Patient Follow-Up', 'Inventory', 'Finance'],
  },
  agro_input: {
    type: 'agro_input',
    label: 'Fertilizer & Agro-Input Shop',
    shortTag: 'Agro-Input',
    description: 'Seeds, fertilizers & agro-chemicals POS, stock management, debts & farmer follow-ups.',
    isHealthcare: false,
    defaultModules: [],
    defaultDepartments: ['Sales', 'Warehouse', 'Finance'],
  },
  pharmacy: {
    type: 'pharmacy',
    label: 'Pharmacy',
    shortTag: 'Pharmacy',
    description: 'Dedicated retail pharmacy ERP: POS, medicine catalogue, batch & expiry inventory, transfers, stock taking, reports, petty cash & online orders.',
    isHealthcare: false,
    defaultModules: [],
    defaultDepartments: ['POS & Dispensing', 'Catalogue & Inventory', 'Reports & Expenses', 'Administration'],
  },
  dispensary: {
    type: 'dispensary',
    label: 'Dispensary',
    shortTag: 'Dispensary',
    description: 'Outpatient registration, triage, consultations, basic laboratory, pharmacy dispensing & insurance.',
    isHealthcare: true,
    defaultModules: ['patients_clinic', 'laboratory', 'pharmacy_dispensing', 'insurance_claims', 'medical_catalogue'],
    defaultDepartments: ['Reception', 'Triage', 'Consultation', 'Laboratory', 'Pharmacy', 'Billing'],
  },
  clinic: {
    type: 'clinic',
    label: 'Outpatient Clinic',
    shortTag: 'Clinic',
    description: 'Patient registry, queue, nursing triage, doctor EMR consultations, lab, imaging & insurance.',
    isHealthcare: true,
    defaultModules: ['patients_clinic', 'laboratory', 'radiology', 'pharmacy_dispensing', 'insurance_claims', 'medical_catalogue'],
    defaultDepartments: ['Reception', 'Triage', 'Consultation', 'Laboratory', 'Radiology', 'Pharmacy', 'Billing'],
  },
  dental_clinic: {
    type: 'dental_clinic',
    label: 'Dental Clinic',
    shortTag: 'Dental Clinic',
    description: 'Patient records, interactive 32-tooth FDI odontogram, dental procedures, X-ray & insurance.',
    isHealthcare: true,
    defaultModules: ['patients_clinic', 'dental_clinic', 'radiology', 'insurance_claims', 'medical_catalogue'],
    defaultDepartments: ['Reception', 'Dental Consultation', 'Dental Procedures', 'Dental X-Ray', 'Billing'],
  },
  hospital: {
    type: 'hospital',
    label: 'Hospital (Full Inpatient & OPD)',
    shortTag: 'Hospital',
    description: 'Complete hospital ERP: OPD, triage, EMR, lab, radiology, dental, wards/beds, nursing, discharge & NHIF.',
    isHealthcare: true,
    defaultModules: [
      'patients_clinic',
      'pharmacy_dispensing',
      'laboratory',
      'dental_clinic',
      'radiology',
      'inpatient_hospital',
      'insurance_claims',
      'medical_catalogue',
    ],
    defaultDepartments: ['Reception', 'Triage', 'OPD Consultation', 'Laboratory', 'Radiology', 'Dental', 'Pharmacy', 'Inpatient Wards', 'Nursing', 'Insurance & Billing', 'Administration'],
  },
  pharmacy_clinic: {
    type: 'pharmacy_clinic',
    label: 'Pharmacy + Clinic',
    shortTag: 'Pharmacy + Clinic',
    description: 'Integrated retail/clinical pharmacy with outpatient consultations, triage, lab & insurance.',
    isHealthcare: true,
    defaultModules: ['patients_clinic', 'pharmacy_dispensing', 'laboratory', 'radiology', 'insurance_claims', 'medical_catalogue'],
    defaultDepartments: ['Reception', 'Triage', 'Consultation', 'Laboratory', 'Pharmacy', 'Billing', 'Administration'],
  },
  pharmacy_dental_clinic: {
    type: 'pharmacy_dental_clinic',
    label: 'Pharmacy + Dental Clinic',
    shortTag: 'Pharmacy + Dental',
    description: 'Combined pharmacy, outpatient clinic, dental odontogram & procedures, lab, imaging & insurance.',
    isHealthcare: true,
    defaultModules: ['patients_clinic', 'dental_clinic', 'pharmacy_dispensing', 'laboratory', 'radiology', 'insurance_claims', 'medical_catalogue'],
    defaultDepartments: ['Reception', 'Consultation', 'Nursing/Triage', 'Dental', 'Laboratory', 'Pharmacy', 'Billing', 'Administration'],
  },
  hospital_pharmacy: {
    type: 'hospital_pharmacy',
    label: 'Hospital + Pharmacy',
    shortTag: 'Hospital + Pharmacy',
    description: 'Full multi-department hospital with integrated retail & inpatient pharmacy, wards, lab, imaging & NHIF.',
    isHealthcare: true,
    defaultModules: [
      'patients_clinic',
      'pharmacy_dispensing',
      'laboratory',
      'dental_clinic',
      'radiology',
      'inpatient_hospital',
      'insurance_claims',
      'medical_catalogue',
    ],
    defaultDepartments: ['Reception', 'Triage', 'Consultation', 'Laboratory', 'Radiology', 'Dental', 'Inpatient Pharmacy', 'Retail Pharmacy', 'Wards & Beds', 'Nursing', 'Insurance & Billing', 'Administration'],
  },
};

export const ALL_HEALTHCARE_MODULE_OPTIONS: Array<{ key: HealthcareModuleKey; label: string }> = [
  { key: 'pharmacy_dispensing', label: 'Pharmacy Prescriptions & Batch Dispensing' },
  { key: 'patients_clinic', label: 'Outpatient Clinic, Queue, Triage & Doctor EMR' },
  { key: 'laboratory', label: 'Laboratory Catalogue & 10-Step Workflow' },
  { key: 'dental_clinic', label: 'Dental Clinic & 32-Tooth Odontogram' },
  { key: 'radiology', label: 'Radiology & Diagnostic Imaging' },
  { key: 'inpatient_hospital', label: 'Hospital Wards, Beds, Nursing & Discharge' },
  { key: 'insurance_claims', label: 'Insurance Management (NHIF & Private Schemes)' },
  { key: 'medical_catalogue', label: 'Medical Service & Price Catalogue' },
];

export const HEALTHCARE_MODULE_LABELS: Record<HealthcareModuleKey, string> = {
  pharmacy_dispensing: 'Pharmacy Prescriptions & Batch Dispensing',
  patients_clinic: 'Outpatient Clinic, Queue, Triage & Doctor EMR',
  laboratory: 'Laboratory Catalogue & 10-Step Workflow',
  dental_clinic: 'Dental Clinic & 32-Tooth Odontogram',
  radiology: 'Radiology & Diagnostic Imaging',
  inpatient_hospital: 'Hospital Wards, Beds, Nursing & Discharge',
  insurance_claims: 'Insurance Management (NHIF & Private Schemes)',
  medical_catalogue: 'Medical Service & Price Catalogue',
};

export const INDUSTRY_CONFIGS = INDUSTRY_PROFILES;

export function isHealthcareBusinessType(businessType?: BusinessType): boolean {
  if (!businessType) return false;
  return Boolean(INDUSTRY_PROFILES[businessType]?.isHealthcare);
}

export function getActiveHealthcareModules(tenant: Tenant | null | undefined): Set<HealthcareModuleKey> {
  if (!tenant) return new Set();
  // Retail Pharmacy uses its own dedicated 13-module Pharmacy Workspace and MUST NEVER load Clinical & Healthcare modules.
  if (isRetailPharmacyTenant(tenant)) return new Set();
  if (Array.isArray(tenant.enabledModules) && tenant.enabledModules.length > 0) {
    return new Set(tenant.enabledModules as HealthcareModuleKey[]);
  }
  const profile = INDUSTRY_PROFILES[tenant.businessType];
  return new Set(profile?.defaultModules || []);
}

export function isHealthcareModuleEnabled(
  tenant: Tenant | null | undefined,
  mod: HealthcareModuleKey
): boolean {
  if (isRetailPharmacyTenant(tenant)) return false;
  return getActiveHealthcareModules(tenant).has(mod);
}

export const FULL_OWNER_PERMISSIONS: StaffPermissions = {
  canViewDashboard: true,
  canManageSales: true,
  canEditSales: true,
  canManageOrders: true,
  canManageMarketplace: true,
  canManageInventory: true,
  canTransferStock: true,
  canViewBuyingCosts: true,
  canManageExpenses: true,
  canManageCustomers: true,
  canManageSms: true,
  canManageFollowUps: true,
  canManageDebts: true,
  canManageSavings: true,
  canManageSuppliers: true,
  canViewReports: true,
  canManageTeam: true,
  canViewAuditTrail: true,
  canManageSettings: true,
  canManagePatients: true,
  canManageTriage: true,
  canManageConsultations: true,
  canManageLab: true,
  canManageDental: true,
  canManageRadiology: true,
  canManagePrescriptions: true,
  canManageInpatient: true,
  canManageInsurance: true,
  canManageMedicalCatalogue: true,
};

export const EMPTY_STAFF_PERMISSIONS: StaffPermissions = {
  canViewDashboard: false,
  canManageSales: false,
  canEditSales: false,
  canManageOrders: false,
  canManageMarketplace: false,
  canManageInventory: false,
  canTransferStock: false,
  canViewBuyingCosts: false,
  canManageExpenses: false,
  canManageCustomers: false,
  canManageSms: false,
  canManageFollowUps: false,
  canManageDebts: false,
  canManageSavings: false,
  canManageSuppliers: false,
  canViewReports: false,
  canManageTeam: false,
  canViewAuditTrail: false,
  canManageSettings: false,
  canManagePatients: false,
  canManageTriage: false,
  canManageConsultations: false,
  canManageLab: false,
  canManageDental: false,
  canManageRadiology: false,
  canManagePrescriptions: false,
  canManageInpatient: false,
  canManageInsurance: false,
  canManageMedicalCatalogue: false,
};

const base = (overrides: Partial<StaffPermissions>): StaffPermissions => ({
  ...EMPTY_STAFF_PERMISSIONS,
  canViewDashboard: true,
  ...overrides,
});

export const ROLE_PERMISSION_PRESETS: Record<StaffRole, StaffPermissions> = {
  manager: base({
    canManageSales: true,
    canEditSales: true,
    canManageOrders: true,
    canManageMarketplace: true,
    canManageInventory: true,
    canTransferStock: true,
    canViewBuyingCosts: false,
    canManageExpenses: true,
    canManageCustomers: true,
    canManageSms: true,
    canManageFollowUps: true,
    canManageDebts: true,
    canManageSavings: true,
    canManageSuppliers: true,
    canViewReports: true,
    canManageTeam: true,
    canViewAuditTrail: true,
    canManagePatients: true,
    canManageInsurance: true,
    canManageMedicalCatalogue: true,
  }),
  hospital_admin: base({
    canManageSales: true,
    canManageOrders: true,
    canManageInventory: true,
    canManageExpenses: true,
    canManageCustomers: true,
    canManageSms: true,
    canManageFollowUps: true,
    canManageDebts: true,
    canManageSuppliers: true,
    canViewReports: true,
    canManageTeam: true,
    canViewAuditTrail: true,
    canManageSettings: true,
    canManagePatients: true,
    canManageInpatient: true,
    canManageInsurance: true,
    canManageMedicalCatalogue: true,
  }),
  clinic_manager: base({
    canManageSales: true,
    canManageInventory: true,
    canManageExpenses: true,
    canManageCustomers: true,
    canManageSms: true,
    canManageFollowUps: true,
    canManageDebts: true,
    canViewReports: true,
    canManageTeam: true,
    canViewAuditTrail: true,
    canManagePatients: true,
    canManageInsurance: true,
    canManageMedicalCatalogue: true,
  }),
  receptionist: base({
    canManageCustomers: true,
    canManagePatients: true,
    canManageSms: true,
    canManageFollowUps: true,
    // Explicitly NO clinical consultation, lab, or dispensing authority
  }),
  records_officer: base({
    canManageCustomers: true,
    canManagePatients: true,
    canViewAuditTrail: true,
  }),
  nurse: base({
    canManagePatients: true,
    canManageTriage: true,
    canManageInpatient: true,
    canManageFollowUps: true,
  }),
  doctor: base({
    canManagePatients: true,
    canManageTriage: true,
    canManageConsultations: true,
    canManageLab: true,
    canManageRadiology: true,
    canManagePrescriptions: true,
    canManageInpatient: true,
    canManageFollowUps: true,
  }),
  specialist_doctor: base({
    canManagePatients: true,
    canManageTriage: true,
    canManageConsultations: true,
    canManageLab: true,
    canManageRadiology: true,
    canManagePrescriptions: true,
    canManageInpatient: true,
    canManageFollowUps: true,
  }),
  dentist: base({
    canManagePatients: true,
    canManageTriage: true,
    canManageConsultations: true,
    canManageDental: true,
    canManageRadiology: true,
    canManagePrescriptions: true,
    canManageFollowUps: true,
  }),
  lab_scientist: base({
    canManagePatients: true,
    canManageLab: true,
  }),
  radiology_staff: base({
    canManagePatients: true,
    canManageRadiology: true,
  }),
  pharmacist: base({
    canManageSales: true,
    canManageOrders: true,
    canManageMarketplace: true,
    canManageInventory: true,
    canManageCustomers: true,
    canManageSms: true,
    canManageFollowUps: true,
    canManagePatients: true,
    canManagePrescriptions: true,
  }),
  pharmacy_assistant: base({
    canManageSales: true,
    canManageOrders: true,
    canManageInventory: true,
    canManageCustomers: true,
    canManagePrescriptions: true,
  }),
  salesperson: base({
    canManageSales: true,
    canManageOrders: true,
    canManageCustomers: true,
    canManageFollowUps: true,
    // Explicitly NO buying prices, overall profit, reports, or expenses access
    canViewReports: false,
    canViewBuyingCosts: false,
  }),
  cashier: base({
    canManageSales: true,
    canManageOrders: true,
    canManageCustomers: true,
    canManageDebts: true,
    canManageInsurance: true,
  }),
  inventory_manager: base({
    canManageOrders: true,
    canManageMarketplace: true,
    canManageInventory: true,
    canTransferStock: true,
    canManageSuppliers: true,
    canViewReports: false,
    canViewBuyingCosts: false,
  }),
  inventory_clerk: base({
    canManageOrders: true,
    canManageMarketplace: true,
    canManageInventory: true,
    canManageSuppliers: true,
  }),
  accountant: base({
    canManageExpenses: true,
    canManageDebts: true,
    canManageSavings: true,
    canManageSuppliers: true,
    canViewReports: true,
    canViewAuditTrail: true,
    canManageInsurance: true,
  }),
  customer_service: base({
    canManageCustomers: true,
    canManageFollowUps: true,
    canManageSms: true,
    canManageOrders: true,
    canViewReports: false,
    canViewBuyingCosts: false,
  }),
  insurance_officer: base({
    canManagePatients: true,
    canManageDebts: true,
    canManageInsurance: true,
    canViewReports: true,
  }),
  ward_manager: base({
    canManagePatients: true,
    canManageTriage: true,
    canManageInpatient: true,
  }),
  custom: base({}),
};

export function isRetailPharmacyTenant(tenant?: Pick<Tenant, 'businessType'> | null): boolean {
  return String(tenant?.businessType || '').trim().toLowerCase() === 'pharmacy';
}

/**
 * Returns true strictly for Supplement Shops (including Fertility Care & Supplements).
 * Guarantees Supplement-Shop-only enhancements never affect Retail Pharmacy or other business types.
 */
export function isSupplementShopTenant(tenant?: Pick<Tenant, 'businessType'> | null): boolean {
  const bt = String(tenant?.businessType || '').trim().toLowerCase();
  return bt === 'supplement_shop' || bt === 'fertility_care';
}

export const PHARMACY_WORKSPACE_TABS = [
  'pharmacy_home',
  'dashboard',
  'pharmacy_pos',
  'pharmacy_approvals',
  'invoices',
  'pharmacy_catalogue',
  'customers',
  'debts',
  'pharmacy_inventory',
  'orders',
  'pharmacy_reports',
  'expenses',
  'pharmacy_staff',
  'pharmacy_sms',
  'support_center',
  'subscription',
  'settings',
] as const;

export type PharmacyWorkspaceTab = (typeof PHARMACY_WORKSPACE_TABS)[number];

export const PHARMACY_ALLOWED_TABS_SET: ReadonlySet<string> = new Set(PHARMACY_WORKSPACE_TABS);

export function sanitizePharmacyTab(tab: string): PharmacyWorkspaceTab {
  if (tab === 'sales') return 'pharmacy_pos';
  if (tab === 'inventory') return 'pharmacy_inventory';
  if (tab === 'reports' || tab === 'expense_reports') return 'pharmacy_reports';
  if (tab === 'employees') return 'pharmacy_staff';
  if (tab === 'communications' || tab === 'sms_settings') return 'pharmacy_sms';
  if (PHARMACY_ALLOWED_TABS_SET.has(tab)) {
    return tab as PharmacyWorkspaceTab;
  }
  return 'pharmacy_home';
}

