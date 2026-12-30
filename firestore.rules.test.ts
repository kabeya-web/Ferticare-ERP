/**
 * Phase 0 Security Rules Verification Specification (Dirty Dozen Adversarial Suite)
 * Designed for execution against the Firebase Emulator Suite (`@firebase/rules-unit-testing`).
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: 'shopA_owner' | 'shopA_cashier' | 'customerB' | 'unverified_spoof' | 'expired_owner';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Cross-Tenant Product Injection',
    actor: 'shopA_owner',
    operation: 'create',
    path: '/tenants/shopB/products/prod_hijack',
    payload: {
      tenantId: 'shopB',
      sku: 'HIJACK-1',
      name: 'Unauthorized Item',
      category: 'Supplements',
      description: 'Cross-tenant write attempt',
      purchasePrice: 10,
      sellingPrice: 20,
      stockQuantity: 5,
      lowStockThreshold: 2,
      expiryDate: '2027-12-31',
      unit: 'box',
      isPublic: true,
      createdBy: 'shopA_owner_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Self-Assigned Super Admin Privilege Escalation',
    actor: 'customerB',
    operation: 'create',
    path: '/users/customerB_uid',
    payload: {
      uid: 'customerB_uid',
      email: 'attacker@example.com',
      displayName: 'Attacker',
      phone: '+255700000000',
      role: 'super_admin',
      tenantId: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Tenant Owner Self-Extending Subscription',
    actor: 'expired_owner',
    operation: 'update',
    path: '/tenants/expired_shop',
    payload: {
      subscriptionStatus: 'active',
      subscriptionExpiresAt: '2099-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Expired Subscription Sale Creation Bypass',
    actor: 'expired_owner',
    operation: 'create',
    path: '/tenants/expired_shop/sales/sale_bypass',
    payload: {
      tenantId: 'expired_shop',
      receiptNumber: 'RCP-999',
      customerId: '',
      customerName: 'Walk-in',
      items: [{ productId: 'p1', name: 'Test', qty: 1, unitPrice: 100, total: 100 }],
      subtotal: 100,
      discount: 0,
      totalAmount: 100,
      amountPaid: 100,
      balanceDue: 0,
      costOfGoods: 50,
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      status: 'completed',
      soldByUid: 'expired_owner_uid',
      soldByName: 'Owner',
      notes: '',
      saleDate: '2026-12-24',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow Ghost Field Injection',
    actor: 'shopA_owner',
    operation: 'create',
    path: '/tenants/shopA/customers/cust_ghost',
    payload: {
      tenantId: 'shopA',
      fullName: 'Ghost User',
      phone: '+255711111111',
      email: 'ghost@example.com',
      address: 'Dar es Salaam',
      notes: '',
      totalPurchases: 0,
      totalDebt: 0,
      lastFollowUpDate: '',
      createdBy: 'shopA_owner_uid',
      isVerifiedAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'ID Poisoning with Invalid Characters',
    actor: 'shopA_owner',
    operation: 'create',
    path: '/tenants/shopA/products/bad!@#id$%^&*()',
    payload: {
      tenantId: 'shopA',
      sku: 'BAD-1',
      name: 'Invalid ID Test',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Unverified Email Admin Spoof',
    actor: 'unverified_spoof',
    operation: 'update',
    path: '/subscriptionPayments/pay_1',
    payload: {
      status: 'approved',
      adminNotes: 'Spoofed approval',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Cross-User PII Read Attempt',
    actor: 'customerB',
    operation: 'get',
    path: '/users/shopA_owner_uid',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Terminal State Reversal on Cancelled Sale',
    actor: 'shopA_owner',
    operation: 'update',
    path: '/tenants/shopA/sales/sale_cancelled',
    payload: {
      status: 'completed',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Staff RBAC Expense Write Escalation',
    actor: 'shopA_cashier',
    operation: 'create',
    path: '/tenants/shopA/expenses/exp_unauth',
    payload: {
      tenantId: 'shopA',
      category: 'Rent',
      description: 'Unauthorized expense',
      amount: 50000,
      paymentMethod: 'cash',
      expenseDate: '2026-12-24',
      recordedByUid: 'shopA_cashier_uid',
      recordedByName: 'Cashier',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Backdated Timestamp Forgery',
    actor: 'shopA_owner',
    operation: 'create',
    path: '/tenants/shopA/expenses/exp_backdated',
    payload: {
      tenantId: 'shopA',
      category: 'Utilities',
      description: 'Forged timestamp',
      amount: 1000,
      paymentMethod: 'cash',
      expenseDate: '2020-01-01',
      recordedByUid: 'shopA_owner_uid',
      recordedByName: 'Owner',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Audit Log Deletion Attempt',
    actor: 'shopA_owner',
    operation: 'delete',
    path: '/auditLogs/log_1',
    expected: 'PERMISSION_DENIED',
  },
];

export interface ProductRbacCase {
  id: number;
  name: string;
  actor: 'system_admin' | 'shopA_owner' | 'shopA_inventory_staff' | 'shopA_cashier' | 'shopA_inactive_staff' | 'unverified_owner';
  operation: 'create' | 'update' | 'delete';
  path: string;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const PRODUCT_CREATION_RBAC_MATRIX: ProductRbacCase[] = [
  { id: 1, name: 'System Admin creates product in Shop A', actor: 'system_admin', operation: 'create', path: '/tenants/shopA/products/prod_sys_a', expected: 'ALLOW' },
  { id: 2, name: 'System Admin creates product in Expired Shop B', actor: 'system_admin', operation: 'create', path: '/tenants/shopB_expired/products/prod_sys_b', expected: 'ALLOW' },
  { id: 3, name: 'System Admin writes productCost in Shop A', actor: 'system_admin', operation: 'create', path: '/tenants/shopA/productCosts/prod_sys_a', expected: 'ALLOW' },
  { id: 4, name: 'Shop Owner creates product in own Shop A', actor: 'shopA_owner', operation: 'create', path: '/tenants/shopA/products/prod_own_a', expected: 'ALLOW' },
  { id: 5, name: 'Shop Owner writes productCost in own Shop A', actor: 'shopA_owner', operation: 'create', path: '/tenants/shopA/productCosts/prod_own_a', expected: 'ALLOW' },
  { id: 6, name: 'Shop Owner A denied creating product in Shop B', actor: 'shopA_owner', operation: 'create', path: '/tenants/shopB/products/prod_cross', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Authorized Staff (canManageInventory=true) creates product (purchasePrice=0) in Shop A', actor: 'shopA_inventory_staff', operation: 'create', path: '/tenants/shopA/products/prod_staff_a', expected: 'ALLOW' },
  { id: 8, name: 'Authorized Staff denied writing productCosts in Shop A', actor: 'shopA_inventory_staff', operation: 'create', path: '/tenants/shopA/productCosts/prod_staff_a', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Authorized Staff denied creating product in Shop B', actor: 'shopA_inventory_staff', operation: 'create', path: '/tenants/shopB/products/prod_staff_cross', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Unauthorized Staff (canManageInventory=false) denied creating product', actor: 'shopA_cashier', operation: 'create', path: '/tenants/shopA/products/prod_cashier', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Inactive Staff (isActive=false) denied creating product', actor: 'shopA_inactive_staff', operation: 'create', path: '/tenants/shopA/products/prod_inactive', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Unverified Owner denied creating product', actor: 'unverified_owner', operation: 'create', path: '/tenants/shopA/products/prod_unverified', expected: 'PERMISSION_DENIED' },
];

