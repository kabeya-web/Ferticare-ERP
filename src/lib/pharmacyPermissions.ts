import type { Employee, StaffPermissions, StaffRole } from '../types/erp';

/**
 * PHARMACY-ONLY Granular Employee Permissions (Categories A - H).
 * Strictly scoped to Retail Pharmacy businesses (`tenant.businessType === 'pharmacy'`).
 * Every permission can be enabled or disabled independently per custom role or per employee.
 */
export interface PharmacyGranularPermissions {
  // A. Products & Inventory (11)
  viewCatalogue: boolean;
  viewSellingPrices: boolean;
  viewPurchaseCosts: boolean;
  addProducts: boolean;
  editProducts: boolean;
  deleteProducts: boolean;
  manageStock: boolean;
  adjustStock: boolean;
  viewStockMovements: boolean;
  manageExpiryDates: boolean;
  viewLowStockAlerts: boolean;

  // B. Sales & POS (12)
  accessPos: boolean;
  createSales: boolean;
  viewOwnSales: boolean;
  viewAllSales: boolean;
  editPendingSales: boolean;
  cancelPendingSales: boolean;
  generateReceipts: boolean;
  printReceipts: boolean;
  reprintReceipts: boolean;
  submitSalesForApproval: boolean;
  approveSales: boolean;
  processReturnsRefunds: boolean;

  // C. Customers (6)
  viewCustomers: boolean;
  registerCustomers: boolean;
  editCustomers: boolean;
  viewCustomerHistory: boolean;
  contactCustomers: boolean;
  manageCustomerRecords: boolean;

  // D. Financial Management (9)
  viewExpenses: boolean;
  recordExpenses: boolean;
  editExpenses: boolean;
  viewDebts: boolean;
  manageDebtPayments: boolean;
  viewFinancialPurchaseCosts: boolean;
  viewProfit: boolean;
  viewFinancialReports: boolean;
  manageFinancialRecords: boolean;

  // E. Employee Management (6)
  viewEmployees: boolean;
  registerEmployees: boolean;
  editEmployees: boolean;
  assignRoles: boolean;
  managePermissions: boolean;
  activateDeactivateEmployees: boolean;

  // F. SMS Management (6)
  accessSms: boolean;
  sendIndividualSms: boolean;
  sendBulkSms: boolean;
  viewSmsHistory: boolean;
  manageSmsTemplates: boolean;
  viewSmsReports: boolean;

  // G. Reports (6)
  viewDailySalesReports: boolean;
  viewMonthlySalesReports: boolean;
  viewInventoryReports: boolean;
  viewEmployeePerformanceReports: boolean;
  viewProfitReports: boolean;
  exportReports: boolean;

  // H. Other Modules (5)
  accessPharmacyDashboard: boolean;
  accessOnlineOrders: boolean;
  accessProformaInvoices: boolean;
  accessSupportHelpCenter: boolean;
  managePharmacySettings: boolean;
}

export type PharmacyPermissionKey = keyof PharmacyGranularPermissions;

export interface PharmacyPermissionDefinition {
  key: PharmacyPermissionKey;
  label: string;
  description: string;
  sensitive?: boolean;
}

export interface PharmacyPermissionCategory {
  code: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
  title: string;
  description: string;
  permissions: PharmacyPermissionDefinition[];
}

export const PHARMACY_PERMISSION_CATEGORIES: PharmacyPermissionCategory[] = [
  {
    code: 'A',
    title: 'Products & Inventory',
    description: 'Control product catalogue visibility, selling vs. purchase pricing, stock operations, and expiry tracking.',
    permissions: [
      { key: 'viewCatalogue', label: 'View Product Catalogue', description: 'Browse pharmacy medicines and products.' },
      { key: 'viewSellingPrices', label: 'View Selling Prices', description: 'See customer selling prices on catalogue and POS.' },
      { key: 'viewPurchaseCosts', label: 'View Purchase Costs', description: 'See confidential buying costs and supplier cost prices.', sensitive: true },
      { key: 'addProducts', label: 'Add Products', description: 'Register new medicines and retail pharmacy items.' },
      { key: 'editProducts', label: 'Edit Products', description: 'Modify product names, prices, and catalogue details.' },
      { key: 'deleteProducts', label: 'Delete Products', description: 'Remove products from the catalogue.', sensitive: true },
      { key: 'manageStock', label: 'Manage Stock (Receive & Transfer)', description: 'Receive stock, record supplier deliveries, and transfers.' },
      { key: 'adjustStock', label: 'Adjust Stock & Stock Takes', description: 'Perform stock takes, losses, damages, and quantity adjustments.', sensitive: true },
      { key: 'viewStockMovements', label: 'View Stock Movement History', description: 'Inspect stock-in, sales, returns, and adjustment logs.' },
      { key: 'manageExpiryDates', label: 'Manage Expiry Dates & Batches', description: 'Update batch numbers and handle expiring stock.' },
      { key: 'viewLowStockAlerts', label: 'View Low-Stock Alerts', description: 'See low-stock and out-of-stock replenishment alerts.' },
    ],
  },
  {
    code: 'B',
    title: 'Sales & POS',
    description: 'Control POS access, transaction creation, receipt printing, sales approval authority, and returns.',
    permissions: [
      { key: 'accessPos', label: 'Access POS', description: 'Open the Pharmacy Point of Sale checkout screen.' },
      { key: 'createSales', label: 'Create Sales', description: 'Record customer sales transactions at POS.' },
      { key: 'viewOwnSales', label: 'View Own Sales', description: 'See sales created by this employee.' },
      { key: 'viewAllSales', label: 'View All Sales', description: 'See sales created by all employees across the pharmacy.' },
      { key: 'editPendingSales', label: 'Edit Pending Sales', description: 'Edit pending or correction-requested sales before approval.' },
      { key: 'cancelPendingSales', label: 'Cancel Pending Sales', description: 'Cancel unapproved pending sales.' },
      { key: 'generateReceipts', label: 'Generate Receipts', description: 'Create digital and printable sale receipts.' },
      { key: 'printReceipts', label: 'Print Receipts', description: 'Print thermal or PDF receipts for transactions.' },
      { key: 'reprintReceipts', label: 'Reprint Receipts', description: 'Reprint historical receipts from the receipt registry.' },
      { key: 'submitSalesForApproval', label: 'Submit Sales for Approval', description: 'Submit POS transactions into the Pending Sales Approval queue.' },
      { key: 'approveSales', label: 'Approve / Reject Sales', description: 'Review and approve or reject employee sales (never own sales unless owner).', sensitive: true },
      { key: 'processReturnsRefunds', label: 'Process Returns & Refunds', description: 'Refund approved sales and restock returned units.', sensitive: true },
    ],
  },
  {
    code: 'C',
    title: 'Customers',
    description: 'Control customer directory access, registration, purchase history, and direct outreach.',
    permissions: [
      { key: 'viewCustomers', label: 'View Customers', description: 'Browse the pharmacy customer directory.' },
      { key: 'registerCustomers', label: 'Register Customers', description: 'Add new pharmacy customer records.' },
      { key: 'editCustomers', label: 'Edit Customer Details', description: 'Update phone numbers, addresses, and customer notes.' },
      { key: 'viewCustomerHistory', label: 'View Customer Purchase History', description: 'Inspect past purchases and payment balances.' },
      { key: 'contactCustomers', label: 'Contact Customers', description: 'Call, WhatsApp, or follow up with customers.' },
      { key: 'manageCustomerRecords', label: 'Manage Customer Records', description: 'Archive, merge, or manage customer consent preferences.' },
    ],
  },
  {
    code: 'D',
    title: 'Financial Management',
    description: 'Strictly control operating expenses, customer debts, confidential costs, and profit figures.',
    permissions: [
      { key: 'viewExpenses', label: 'View Expenses', description: 'Inspect pharmacy operating expense records.' },
      { key: 'recordExpenses', label: 'Record Expenses', description: 'Log new pharmacy expenses and petty cash disbursements.' },
      { key: 'editExpenses', label: 'Edit / Void Expenses', description: 'Modify or void existing expense records.', sensitive: true },
      { key: 'viewDebts', label: 'View Customer Debts', description: 'View unpaid balances and credit sales.' },
      { key: 'manageDebtPayments', label: 'Manage Debt Payments', description: 'Record customer debt repayments and settle balances.' },
      { key: 'viewFinancialPurchaseCosts', label: 'View Purchase Costs (Finance)', description: 'Access COGS and historical product purchase cost snapshots.', sensitive: true },
      { key: 'viewProfit', label: 'View Profit & Margins', description: 'See Gross Profit, Net Profit, and Profit Margin analytics.', sensitive: true },
      { key: 'viewFinancialReports', label: 'View Financial Reports', description: 'Access P&L, cash flow, and financial summaries.', sensitive: true },
      { key: 'manageFinancialRecords', label: 'Manage Financial Records', description: 'Manage financial adjustments and petty cash reconciliations.', sensitive: true },
    ],
  },
  {
    code: 'E',
    title: 'Employee Management',
    description: 'Delegate staff administration, role creation, permissions, and account status controls.',
    permissions: [
      { key: 'viewEmployees', label: 'View Employees', description: 'See pharmacy staff directory and activity summaries.' },
      { key: 'registerEmployees', label: 'Register / Invite Employees', description: 'Create new staff invitations and accounts.', sensitive: true },
      { key: 'editEmployees', label: 'Edit Employees', description: 'Update staff profiles, branch, and contact details.', sensitive: true },
      { key: 'assignRoles', label: 'Assign Roles', description: 'Assign built-in or custom pharmacy roles to staff.', sensitive: true },
      { key: 'managePermissions', label: 'Manage Granular Permissions', description: 'Customize individual staff permissions and auto-approval rules.', sensitive: true },
      { key: 'activateDeactivateEmployees', label: 'Activate / Suspend / Deactivate', description: 'Suspend or reactivate employee access.', sensitive: true },
    ],
  },
  {
    code: 'F',
    title: 'SMS Management',
    description: 'Control NextSMS individual and bulk customer messaging, templates, and delivery logs.',
    permissions: [
      { key: 'accessSms', label: 'Access SMS Section', description: 'Open the Pharmacy SMS Management module.' },
      { key: 'sendIndividualSms', label: 'Send Individual SMS', description: 'Dispatch single SMS messages to individual customers.' },
      { key: 'sendBulkSms', label: 'Send Bulk SMS Campaigns', description: 'Send bulk SMS broadcasts to customer segments or CSV lists.', sensitive: true },
      { key: 'viewSmsHistory', label: 'View SMS History', description: 'Inspect sent SMS logs and message contents.' },
      { key: 'manageSmsTemplates', label: 'Manage SMS Templates', description: 'Edit and create Pharmacy SMS message templates.' },
      { key: 'viewSmsReports', label: 'View SMS Usage & Delivery Reports', description: 'Review delivery rates, failed SMS counts, and balance usage.' },
    ],
  },
  {
    code: 'G',
    title: 'Reports',
    description: 'Control access to operational, inventory, staff performance, and confidential profit reports.',
    permissions: [
      { key: 'viewDailySalesReports', label: 'View Daily Sales Reports', description: 'View daily confirmed POS & online sales summaries.' },
      { key: 'viewMonthlySalesReports', label: 'View Monthly Sales Reports', description: 'View monthly and annual sales performance trends.' },
      { key: 'viewInventoryReports', label: 'View Inventory Reports', description: 'View stock valuation, expiry, and movement reports.' },
      { key: 'viewEmployeePerformanceReports', label: 'View Employee Performance Reports', description: 'Compare sales, approvals, and activity per employee.' },
      { key: 'viewProfitReports', label: 'View Profit Reports', description: 'View profit per product, per transaction, and P&L reports.', sensitive: true },
      { key: 'exportReports', label: 'Export Reports (CSV / PDF)', description: 'Download report exports and spreadsheets.' },
    ],
  },
  {
    code: 'H',
    title: 'Other Modules',
    description: 'Control access to Pharmacy Dashboard, Online Orders, Proforma Invoices, Help Center, and Settings.',
    permissions: [
      { key: 'accessPharmacyDashboard', label: 'Access Pharmacy Dashboard', description: 'View the Pharmacy Overview & Dashboard screen.' },
      { key: 'accessOnlineOrders', label: 'Access Online Orders', description: 'Manage storefront orders and order fulfilment.' },
      { key: 'accessProformaInvoices', label: 'Access Proforma Invoices', description: 'Generate and manage proforma invoices and quotes.' },
      { key: 'accessSupportHelpCenter', label: 'Access Support / Help Center', description: 'Open user guides and submit support tickets.' },
      { key: 'managePharmacySettings', label: 'Manage Pharmacy Settings', description: 'Configure pharmacy details, approval policy, and office POS.', sensitive: true },
    ],
  },
];

export const ALL_PHARMACY_PERMISSION_KEYS: PharmacyPermissionKey[] = PHARMACY_PERMISSION_CATEGORIES.flatMap((c) =>
  c.permissions.map((p) => p.key)
);

export function createEmptyPharmacyPermissions(): PharmacyGranularPermissions {
  const out = {} as PharmacyGranularPermissions;
  for (const key of ALL_PHARMACY_PERMISSION_KEYS) {
    out[key] = false;
  }
  return out;
}

export function createFullPharmacyPermissions(): PharmacyGranularPermissions {
  const out = {} as PharmacyGranularPermissions;
  for (const key of ALL_PHARMACY_PERMISSION_KEYS) {
    out[key] = true;
  }
  return out;
}

export interface PharmacyCustomRole {
  id: string;
  name: string;
  description: string;
  baseRole: StaffRole;
  requiresSaleApproval: boolean;
  permissions: PharmacyGranularPermissions;
  isSystemPreset?: boolean;
  updatedAtIso?: string;
}

export interface PharmacyCustomRoleLike {
  id: string;
  name: string;
  description: string;
  baseRole: StaffRole;
  requiresSaleApproval: boolean;
  permissions: Partial<PharmacyGranularPermissions> | Record<string, boolean>;
  isSystemPreset?: boolean;
  updatedAtIso?: string;
}

export interface PharmacyApprovalSettings {
  mode: 'all_employees' | 'selected_roles' | 'selected_employees';
  /** Role IDs (either StaffRole or PharmacyCustomRole.id) that require approval when mode === 'selected_roles'. */
  approvalRequiredRoles: string[];
  /** Employee userIds allowed to create auto-approved sales when mode === 'selected_employees'. */
  autoApprovedEmployeeIds: string[];
  /** Allow an employee with approveSales permission to approve their own sale (default: false — strictly blocked). */
  allowSelfApproval?: boolean;
}

export const DEFAULT_PHARMACY_APPROVAL_SETTINGS: PharmacyApprovalSettings = {
  mode: 'all_employees',
  approvalRequiredRoles: ['cashier', 'pharmacy_assistant', 'pharmacist', 'inventory_clerk', 'custom'],
  autoApprovedEmployeeIds: [],
  allowSelfApproval: false,
};

function withPerms(enabled: PharmacyPermissionKey[]): PharmacyGranularPermissions {
  const base = createEmptyPharmacyPermissions();
  for (const k of enabled) {
    base[k] = true;
  }
  return base;
}

export const DEFAULT_PHARMACY_ROLE_PRESETS: PharmacyCustomRole[] = [
  {
    id: 'preset_cashier',
    name: 'Pharmacy Cashier',
    description: 'POS checkout, customer registration, receipts, and submitting sales for approval. No access to costs or profit.',
    baseRole: 'cashier',
    requiresSaleApproval: true,
    isSystemPreset: true,
    permissions: withPerms([
      'viewCatalogue',
      'viewSellingPrices',
      'viewLowStockAlerts',
      'accessPos',
      'createSales',
      'viewOwnSales',
      'editPendingSales',
      'cancelPendingSales',
      'generateReceipts',
      'printReceipts',
      'submitSalesForApproval',
      'viewCustomers',
      'registerCustomers',
      'viewCustomerHistory',
      'viewDebts',
      'accessPharmacyDashboard',
      'accessSupportHelpCenter',
    ]),
  },
  {
    id: 'preset_pharmacy_assistant',
    name: 'Pharmacy Assistant / Dispenser',
    description: 'Dispensing POS, stock viewing, customer management, online orders, and submitting sales for approval.',
    baseRole: 'pharmacy_assistant',
    requiresSaleApproval: true,
    isSystemPreset: true,
    permissions: withPerms([
      'viewCatalogue',
      'viewSellingPrices',
      'viewStockMovements',
      'viewLowStockAlerts',
      'manageExpiryDates',
      'accessPos',
      'createSales',
      'viewOwnSales',
      'editPendingSales',
      'cancelPendingSales',
      'generateReceipts',
      'printReceipts',
      'reprintReceipts',
      'submitSalesForApproval',
      'viewCustomers',
      'registerCustomers',
      'editCustomers',
      'viewCustomerHistory',
      'contactCustomers',
      'accessPharmacyDashboard',
      'accessOnlineOrders',
      'accessProformaInvoices',
      'accessSupportHelpCenter',
    ]),
  },
  {
    id: 'preset_pharmacist',
    name: 'Pharmacist',
    description: 'Full catalogue, stock & expiry management, POS, online orders, customer outreach, and operational reports (no buying costs/profit by default).',
    baseRole: 'pharmacist',
    requiresSaleApproval: true,
    isSystemPreset: true,
    permissions: withPerms([
      'viewCatalogue',
      'viewSellingPrices',
      'addProducts',
      'editProducts',
      'manageStock',
      'adjustStock',
      'viewStockMovements',
      'manageExpiryDates',
      'viewLowStockAlerts',
      'accessPos',
      'createSales',
      'viewOwnSales',
      'viewAllSales',
      'editPendingSales',
      'cancelPendingSales',
      'generateReceipts',
      'printReceipts',
      'reprintReceipts',
      'submitSalesForApproval',
      'viewCustomers',
      'registerCustomers',
      'editCustomers',
      'viewCustomerHistory',
      'contactCustomers',
      'manageCustomerRecords',
      'viewDebts',
      'accessSms',
      'sendIndividualSms',
      'viewSmsHistory',
      'viewDailySalesReports',
      'viewInventoryReports',
      'accessPharmacyDashboard',
      'accessOnlineOrders',
      'accessProformaInvoices',
      'accessSupportHelpCenter',
    ]),
  },
  {
    id: 'preset_inventory_clerk',
    name: 'Inventory & Stock Clerk',
    description: 'Catalogue, stock receiving, adjustments, expiry tracking, and inventory reports.',
    baseRole: 'inventory_clerk',
    requiresSaleApproval: true,
    isSystemPreset: true,
    permissions: withPerms([
      'viewCatalogue',
      'viewSellingPrices',
      'addProducts',
      'editProducts',
      'manageStock',
      'adjustStock',
      'viewStockMovements',
      'manageExpiryDates',
      'viewLowStockAlerts',
      'viewInventoryReports',
      'accessPharmacyDashboard',
      'accessSupportHelpCenter',
    ]),
  },
  {
    id: 'preset_accountant',
    name: 'Pharmacy Accountant',
    description: 'Expenses, customer debts, financial summaries, and sales/inventory reports. Profit & costs optional.',
    baseRole: 'accountant',
    requiresSaleApproval: true,
    isSystemPreset: true,
    permissions: withPerms([
      'viewCatalogue',
      'viewSellingPrices',
      'viewAllSales',
      'reprintReceipts',
      'viewCustomers',
      'viewCustomerHistory',
      'viewExpenses',
      'recordExpenses',
      'viewDebts',
      'manageDebtPayments',
      'viewDailySalesReports',
      'viewMonthlySalesReports',
      'viewInventoryReports',
      'viewEmployeePerformanceReports',
      'exportReports',
      'accessPharmacyDashboard',
      'accessProformaInvoices',
      'accessSupportHelpCenter',
    ]),
  },
  {
    id: 'preset_pharmacy_manager',
    name: 'Pharmacy Manager',
    description: 'Supervises daily operations, approves staff sales, manages inventory, expenses, SMS, and staff activity.',
    baseRole: 'manager',
    requiresSaleApproval: false,
    isSystemPreset: true,
    permissions: withPerms([
      'viewCatalogue',
      'viewSellingPrices',
      'addProducts',
      'editProducts',
      'manageStock',
      'adjustStock',
      'viewStockMovements',
      'manageExpiryDates',
      'viewLowStockAlerts',
      'accessPos',
      'createSales',
      'viewOwnSales',
      'viewAllSales',
      'editPendingSales',
      'cancelPendingSales',
      'generateReceipts',
      'printReceipts',
      'reprintReceipts',
      'submitSalesForApproval',
      'approveSales',
      'processReturnsRefunds',
      'viewCustomers',
      'registerCustomers',
      'editCustomers',
      'viewCustomerHistory',
      'contactCustomers',
      'manageCustomerRecords',
      'viewExpenses',
      'recordExpenses',
      'viewDebts',
      'manageDebtPayments',
      'viewEmployees',
      'accessSms',
      'sendIndividualSms',
      'sendBulkSms',
      'viewSmsHistory',
      'manageSmsTemplates',
      'viewSmsReports',
      'viewDailySalesReports',
      'viewMonthlySalesReports',
      'viewInventoryReports',
      'viewEmployeePerformanceReports',
      'exportReports',
      'accessPharmacyDashboard',
      'accessOnlineOrders',
      'accessProformaInvoices',
      'accessSupportHelpCenter',
    ]),
  },
];

/**
 * Derive fallback PharmacyGranularPermissions from legacy coarse StaffPermissions
 * when an existing Pharmacy employee record does not yet have `pharmacyPermissions`.
 * Strictly keeps confidential costs/profit and sales approval OFF unless explicitly set.
 */
export function derivePharmacyPermissionsFromLegacy(
  emp?: Partial<Employee> | null
): PharmacyGranularPermissions {
  const perms = createEmptyPharmacyPermissions();
  if (!emp) return perms;

  const rolePreset = DEFAULT_PHARMACY_ROLE_PRESETS.find((r) => r.baseRole === emp.role);
  if (rolePreset) {
    Object.assign(perms, rolePreset.permissions);
  }

  // Respect coarse flags as authoritative floor/ceiling for legacy staff records
  if (emp.canViewDashboard !== false) perms.accessPharmacyDashboard = true;
  perms.accessSupportHelpCenter = true;

  if (emp.canManageSales) {
    perms.accessPos = true;
    perms.createSales = true;
    perms.viewOwnSales = true;
    perms.editPendingSales = true;
    perms.cancelPendingSales = true;
    perms.generateReceipts = true;
    perms.printReceipts = true;
    perms.submitSalesForApproval = true;
    perms.viewCatalogue = true;
    perms.viewSellingPrices = true;
    perms.accessProformaInvoices = true;
  } else {
    perms.accessPos = false;
    perms.createSales = false;
    perms.submitSalesForApproval = false;
  }

  if (emp.canManageInventory) {
    perms.viewCatalogue = true;
    perms.viewSellingPrices = true;
    perms.addProducts = true;
    perms.editProducts = true;
    perms.manageStock = true;
    perms.adjustStock = true;
    perms.viewStockMovements = true;
    perms.manageExpiryDates = true;
    perms.viewLowStockAlerts = true;
  }

  if (emp.canManageCustomers) {
    perms.viewCustomers = true;
    perms.registerCustomers = true;
    perms.editCustomers = true;
    perms.viewCustomerHistory = true;
    perms.contactCustomers = true;
    perms.manageCustomerRecords = true;
  }

  if (emp.canManageExpenses) {
    perms.viewExpenses = true;
    perms.recordExpenses = true;
  }

  if (emp.canManageDebts) {
    perms.viewDebts = true;
    perms.manageDebtPayments = true;
  }

  if (emp.canManageSms) {
    perms.accessSms = true;
    perms.sendIndividualSms = true;
    perms.viewSmsHistory = true;
    perms.viewSmsReports = true;
  }

  if (emp.canManageOrders) {
    perms.accessOnlineOrders = true;
  }

  if (emp.canViewReports) {
    perms.viewDailySalesReports = true;
    perms.viewMonthlySalesReports = true;
    perms.viewInventoryReports = true;
  }

  if (emp.canManageTeam) {
    perms.viewEmployees = true;
  }

  // Confidential financials NEVER auto-enabled by legacy flags
  perms.viewPurchaseCosts = false;
  perms.viewFinancialPurchaseCosts = false;
  perms.viewProfit = false;
  perms.viewProfitReports = false;
  perms.viewFinancialReports = false;
  perms.manageFinancialRecords = false;

  return perms;
}

/**
 * Resolve effective PharmacyGranularPermissions for the active user.
 * - Shop Owner & System Admin get full Pharmacy permissions.
 * - Inactive employees get zero permissions.
 * - Active employees start from custom role (if assigned) or legacy derivation,
 *   then apply per-employee explicit `pharmacyPermissions` overrides.
 */
export function resolvePharmacyPermissions(params: {
  isOwnerOrAdmin: boolean;
  employee?: Employee | null;
  customRoles?: PharmacyCustomRoleLike[] | null;
}): PharmacyGranularPermissions {
  if (params.isOwnerOrAdmin) {
    return createFullPharmacyPermissions();
  }
  const emp = params.employee;
  if (!emp || !emp.isActive) {
    return createEmptyPharmacyPermissions();
  }

  const allRoles: PharmacyCustomRoleLike[] = [
    ...DEFAULT_PHARMACY_ROLE_PRESETS,
    ...(params.customRoles || []),
  ];
  const matchedCustomRole = emp.customRoleId
    ? allRoles.find((r) => r.id === emp.customRoleId)
    : undefined;

  const base: PharmacyGranularPermissions = matchedCustomRole
    ? (() => {
        const merged = createEmptyPharmacyPermissions();
        const rolePerms = matchedCustomRole.permissions as Record<string, unknown>;
        for (const key of ALL_PHARMACY_PERMISSION_KEYS) {
          if (typeof rolePerms[key] === 'boolean') {
            merged[key] = rolePerms[key] as boolean;
          }
        }
        return merged;
      })()
    : derivePharmacyPermissionsFromLegacy(emp);

  if (emp.pharmacyPermissions && typeof emp.pharmacyPermissions === 'object') {
    for (const key of ALL_PHARMACY_PERMISSION_KEYS) {
      if (typeof emp.pharmacyPermissions[key] === 'boolean') {
        base[key] = emp.pharmacyPermissions[key] as boolean;
      }
    }
  }

  return base;
}

/**
 * Map PharmacyGranularPermissions back to coarse StaffPermissions
 * so Firestore Security Rules stay synchronized with granular settings.
 */
export function mapPharmacyPermissionsToCoarse(
  gp: PharmacyGranularPermissions
): StaffPermissions {
  return {
    canViewDashboard: gp.accessPharmacyDashboard,
    canManageSales: gp.accessPos || gp.createSales || gp.approveSales || gp.processReturnsRefunds || gp.accessProformaInvoices,
    canManageOrders: gp.accessOnlineOrders,
    canManageMarketplace: false,
    canManageInventory: gp.addProducts || gp.editProducts || gp.deleteProducts || gp.manageStock || gp.adjustStock || gp.manageExpiryDates,
    canManageExpenses: gp.recordExpenses || gp.editExpenses || gp.manageFinancialRecords,
    canManageCustomers: gp.registerCustomers || gp.editCustomers || gp.manageCustomerRecords,
    canManageSms: gp.accessSms || gp.sendIndividualSms || gp.sendBulkSms || gp.manageSmsTemplates,
    canManageFollowUps: gp.contactCustomers,
    canManageDebts: gp.manageDebtPayments,
    canManageSavings: false,
    canManageSuppliers: gp.manageStock && (gp.viewPurchaseCosts || gp.viewFinancialPurchaseCosts),
    canViewReports:
      gp.viewDailySalesReports ||
      gp.viewMonthlySalesReports ||
      gp.viewInventoryReports ||
      gp.viewEmployeePerformanceReports ||
      gp.viewProfitReports ||
      gp.viewFinancialReports,
    canManageTeam:
      gp.registerEmployees ||
      gp.editEmployees ||
      gp.assignRoles ||
      gp.managePermissions ||
      gp.activateDeactivateEmployees,
    canViewAuditTrail: gp.viewEmployees || gp.approveSales || gp.viewFinancialReports,
    canManageSettings: gp.managePharmacySettings,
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
}

/**
 * Determine whether a sale created by the current actor requires Admin/Manager Approval.
 * - Shop Owners & System Admins always create auto-approved sales (unless using Office POS on behalf of a staff member who requires approval).
 * - Default policy (`all_employees`): EVERY employee sale starts as `PENDING APPROVAL`.
 * - `selected_roles`: Requires approval if the employee's role or customRoleId is in `approvalRequiredRoles`.
 * - `selected_employees`: Requires approval UNLESS the employee is explicitly in `autoApprovedEmployeeIds` or `employee.autoApproveSales === true`.
 */
export function shouldPharmacySaleRequireApproval(params: {
  isOwnerOrAdmin: boolean;
  officePosMode?: boolean;
  employee?: Employee | null;
  approvalSettings?: PharmacyApprovalSettings | null;
  customRoles?: PharmacyCustomRoleLike[] | null;
}): boolean {
  if (params.isOwnerOrAdmin && !params.officePosMode) {
    return false;
  }

  const cfg: PharmacyApprovalSettings = {
    ...DEFAULT_PHARMACY_APPROVAL_SETTINGS,
    ...(params.approvalSettings || {}),
  };

  const emp = params.employee;
  if (!emp) {
    // Unknown/unlinked operator or Office POS session without an auto-approved profile always requires approval
    return true;
  }

  if (cfg.mode === 'all_employees') {
    return true;
  }

  if (cfg.mode === 'selected_employees') {
    if (emp.autoApproveSales === true) return false;
    if (cfg.autoApprovedEmployeeIds.includes(emp.userId) || cfg.autoApprovedEmployeeIds.includes(emp.id)) {
      return false;
    }
    return true;
  }

  if (cfg.mode === 'selected_roles') {
    const roleIds = new Set(cfg.approvalRequiredRoles || []);
    if (emp.customRoleId && roleIds.has(emp.customRoleId)) return true;
    if (roleIds.has(emp.role)) return true;
    const customRole = (params.customRoles || []).find((r) => r.id === emp.customRoleId);
    if (customRole) return customRole.requiresSaleApproval;
    return false;
  }

  return true;
}

/**
 * Determine whether `actorUid` is allowed to approve/reject a specific sale.
 * Enforces: employees CANNOT approve their own sales unless they are Owner/Admin
 * or explicitly permitted by Pharmacy approval settings (`allowSelfApproval === true`).
 */
export function canActorApprovePharmacySale(params: {
  actorUid: string;
  isOwnerOrAdmin: boolean;
  permissions: PharmacyGranularPermissions;
  saleSoldByUid: string;
  approvalSettings?: PharmacyApprovalSettings | null;
}): { allowed: boolean; reason?: string } {
  if (params.isOwnerOrAdmin) {
    return { allowed: true };
  }
  if (!params.permissions.approveSales) {
    return { allowed: false, reason: 'You do not have permission to approve or reject sales.' };
  }
  if (
    params.saleSoldByUid === params.actorUid &&
    params.approvalSettings?.allowSelfApproval !== true
  ) {
    return {
      allowed: false,
      reason: 'Employees cannot approve their own sales. Another authorized approver or the Shop Owner must review this sale.',
    };
  }
  return { allowed: true };
}
