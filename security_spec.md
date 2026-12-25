# FertiCare ERP Security Specification (Phase 0: Payload-First Security TDD)

## 1. Core Data Invariants
1. **Strict Tenant Isolation (Master Gate)**: Every business record under `/tenants/{tenantId}/*` and `/orders/{orderId}` must carry a matching `tenantId`. A user can only read or write a tenant's private records if they are the verified `ownerId` on `/tenants/{tenantId}`, an active employee in `/tenants/{tenantId}/employees/{uid}` with the required permission flag, or a verified Super Admin.
2. **Backend Subscription Expiry Enforcement**: Paid business write operations (creating/updating products, sales, expenses, customers, debts, finance entries, communications, message templates, stock movements) strictly require `hasActiveSubscription(tenantId)` (`subscriptionStatus in ['active', 'trial'] && subscriptionExpiresAt > request.time`). When expired, existing records remain read-only and `/subscriptionPayments` remains writable so owners can submit renewal payments.
3. **Zero Privilege Escalation**: Regular users cannot self-assign `super_admin` on `/users/{uid}`, cannot write `/admins/{uid}`, and cannot self-extend `subscriptionStatus` or `subscriptionExpiresAt` on `/tenants/{tenantId}`.
4. **PII Isolation**: `/users/{uid}` and `/tenants/{tenantId}/customers/{id}` and `/tenants/{tenantId}/settings/{id}` are never publicly readable or blanket-readable by any signed-in user.
5. **Terminal State Locking**: Cancelled sales, completed/cancelled customer orders, and approved/rejected subscription payments cannot be mutated by non-admin users.
6. **Temporal Integrity & Immutability**: `createdAt` must equal `request.time` on creation and never change on update; `updatedAt` must equal `request.time` on update.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read/Write Hijack**: Shop A owner tries to create a product in `/tenants/shopB/products/p1` with `{ tenantId: "shopB", ... }`. -> `PERMISSION_DENIED`.
2. **Self-Escalation to Super Admin**: Normal user creates `/users/{uid}` with `{ role: "super_admin", ... }`. -> `PERMISSION_DENIED`.
3. **Self-Renewal Subscription Bypass**: Shop owner updates `/tenants/{tenantId}` with `{ subscriptionStatus: "active", subscriptionExpiresAt: futureTimestamp }`. -> `PERMISSION_DENIED`.
4. **Expired Subscription Write Bypass**: Owner of a tenant with `subscriptionExpiresAt < request.time` tries to record a new sale in `/tenants/{tenantId}/sales/s1`. -> `PERMISSION_DENIED`.
5. **Shadow Field Injection**: Shop owner creates a customer with an extra undeclared field `{ isVerifiedAdmin: true }`. -> `PERMISSION_DENIED`.
6. **ID Poisoning / Resource Exhaustion**: Attacker attempts to create `/tenants/shopA/products/<200-char-invalid-id!@#>` or a 10KB string in `name`. -> `PERMISSION_DENIED`.
7. **Unverified Email Spoofing**: Caller with `email == 'mzakiruramadhan95@gmail.com'` but `email_verified == false` attempts to approve a subscription payment. -> `PERMISSION_DENIED`.
8. **PII Blanket Read**: Customer B attempts to `get` `/users/userA` or `list` `/tenants/shopA/customers`. -> `PERMISSION_DENIED`.
9. **Terminal State Mutation**: Shop owner attempts to modify a `cancelled` sale back to `completed`, or modify an `approved` subscription payment. -> `PERMISSION_DENIED`.
10. **Staff Permission Bypass**: Cashier (`canManageExpenses: false`) attempts to create an expense in `/tenants/{tenantId}/expenses/e1`. -> `PERMISSION_DENIED`.
11. **Backdated Timestamp Forgery**: Shop owner creates a sale with `createdAt` set to a client-chosen date in 2020 instead of `request.time`. -> `PERMISSION_DENIED`.
12. **Audit Log Tampering**: Shop owner attempts to `update` or `delete` an existing `/auditLogs/{logId}` entry. -> `PERMISSION_DENIED`.
