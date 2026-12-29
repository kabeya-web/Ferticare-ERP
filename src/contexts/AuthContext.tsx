import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, googleProvider } from '../lib/firebase';
import {
  checkPhoneAvailability,
  claimStaffInvite,
  endSupportAccessSession,
  listAuthorizedShopsForUser,
  listMyOwnershipTransferRequests,
  resolveLoginIdentifierToEmail,
  startSupportAccessSession,
  switchUserActiveTenant,
  syncPhoneLoginIndex,
  type AuthorizedShopSummary,
} from '../lib/firestoreService';
import { clampStr, isTimestampExpired, maskEmailAddress, normalizeLoginPhone } from '../lib/format';
import {
  FIELD_LIMITS,
  type Employee,
  type OwnershipTransferRequest,
  type StaffPermissions,
  type Tenant,
  type UserProfile,
  type UserRole,
} from '../types/erp';

export interface PendingOwnershipClaimDraft {
  shopName: string;
  fullName: string;
  contactPhone: string;
  notes?: string;
  claimIntent?: boolean;
}

export interface ActiveSupportSession {
  sessionId: string;
  tenant: Tenant;
  reason: string;
  restrictedInvestigation: boolean;
  startedAtIso: string;
}

import { EMPTY_STAFF_PERMISSIONS, FULL_OWNER_PERMISSIONS } from '../lib/industryModules';
import {
  AUTHORIZED_SYSTEM_ADMIN_EMAIL,
  isAuthorizedSystemAdminIdentity,
} from '../lib/systemAdmin';

const BOOTSTRAPPED_ADMIN_EMAIL = AUTHORIZED_SYSTEM_ADMIN_EMAIL;
const OWNER_FULL_PERMISSIONS: StaffPermissions = FULL_OWNER_PERMISSIONS;
const EMPTY_PERMISSIONS: StaffPermissions = EMPTY_STAFF_PERMISSIONS;

const PENDING_INVITE_STORAGE_KEY = 'ferticare_pending_invite_code';
const PENDING_OWNERSHIP_CLAIM_KEY = 'ferticare_pending_ownership_claim';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  tenant: Tenant | null;
  employeeRecord: Employee | null;
  authorizedShops: AuthorizedShopSummary[];
  myOwnershipRequests: OwnershipTransferRequest[];
  pendingInviteCode: string;
  setPendingInviteCode: (code: string) => void;
  pendingOwnershipClaim: PendingOwnershipClaimDraft | null;
  setPendingOwnershipClaim: (draft: PendingOwnershipClaimDraft | null) => void;
  refreshMyOwnershipRequests: () => Promise<void>;
  switchShop: (targetTenantId: string) => Promise<void>;
  isSuperAdmin: boolean;
  canApproveOwnershipTransfers: boolean;
  isTenantOwner: boolean;
  canViewAdminFinancials: boolean;
  isSubscriptionExpired: boolean;
  permissions: StaffPermissions;
  authReady: boolean;
  loadingContext: boolean;
  supportSession: ActiveSupportSession | null;
  enterSupportAccess: (targetTenant: Tenant, reason: string, restrictedInvestigation: boolean) => Promise<void>;
  exitSupportAccess: () => Promise<void>;
  refreshAccount: () => Promise<void>;
  signInGoogle: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signInWithEmailOrPhone: (identifier: string, password: string) => Promise<void>;
  registerEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    role: 'shop_owner' | 'shop_staff' | 'customer';
  }) => Promise<void>;
  sendResetPassword: (email: string) => Promise<void>;
  sendPasswordResetByIdentifier: (
    identifier: string
  ) => Promise<{ maskedEmail: string; usedPhone: boolean }>;
  resendVerificationEmail: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [employeeRecord, setEmployeeRecord] = useState<Employee | null>(null);
  const [authorizedShops, setAuthorizedShops] = useState<AuthorizedShopSummary[]>([]);
  const [myOwnershipRequests, setMyOwnershipRequests] = useState<OwnershipTransferRequest[]>([]);
  const [pendingInviteCode, setPendingInviteCodeState] = useState<string>(() => {
    try {
      return sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [pendingOwnershipClaim, setPendingOwnershipClaimState] = useState<PendingOwnershipClaimDraft | null>(() => {
    try {
      const raw = sessionStorage.getItem(PENDING_OWNERSHIP_CLAIM_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PendingOwnershipClaimDraft>;
      if (typeof parsed.shopName === 'string' || parsed.claimIntent === true) {
        return {
          shopName: typeof parsed.shopName === 'string' ? parsed.shopName : '',
          fullName: typeof parsed.fullName === 'string' ? parsed.fullName : '',
          contactPhone: typeof parsed.contactPhone === 'string' ? parsed.contactPhone : '',
          notes: typeof parsed.notes === 'string' ? parsed.notes : '',
          claimIntent: Boolean(parsed.claimIntent),
        };
      }
      return null;
    } catch {
      return null;
    }
  });
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [loadingContext, setLoadingContext] = useState(true);
  const [supportSession, setSupportSession] = useState<ActiveSupportSession | null>(null);

  const setPendingInviteCode = useCallback((code: string) => {
    const clean = code.trim();
    setPendingInviteCodeState(clean);
    try {
      if (clean) {
        sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, clean);
      } else {
        sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setPendingOwnershipClaim = useCallback((draft: PendingOwnershipClaimDraft | null) => {
    setPendingOwnershipClaimState(draft);
    try {
      if (
        draft &&
        (draft.claimIntent || draft.shopName.trim() || draft.fullName.trim() || draft.contactPhone.trim())
      ) {
        sessionStorage.setItem(PENDING_OWNERSHIP_CLAIM_KEY, JSON.stringify(draft));
      } else {
        sessionStorage.removeItem(PENDING_OWNERSHIP_CLAIM_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const refreshMyOwnershipRequests = useCallback(async () => {
    if (!auth.currentUser || !auth.currentUser.emailVerified) {
      setMyOwnershipRequests([]);
      return;
    }
    const reqs = await listMyOwnershipTransferRequests(auth.currentUser.uid).catch(() => []);
    setMyOwnershipRequests(reqs);
  }, []);

  const loadAccountState = useCallback(async (user: User | null) => {
    if (!user) {
      setProfile(null);
      setTenant(null);
      setEmployeeRecord(null);
      setAuthorizedShops([]);
      setMyOwnershipRequests([]);
      setIsSuperAdmin(false);
      setLoadingContext(false);
      return;
    }

    setLoadingContext(true);
    try {
      const normalizedEmail = (user.email || '').trim().toLowerCase();
      const isBootstrappedEmail =
        user.emailVerified &&
        normalizedEmail === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
      let adminFlag = isBootstrappedEmail;

      if (user.emailVerified) {
        try {
          const adminRef = doc(db, 'admins', user.uid);
          const adminSnap = await getDoc(adminRef);
          if (adminSnap.exists()) {
            adminFlag = true;
          } else if (isBootstrappedEmail) {
            // Ensure the bootstrapped System Admin's authenticated UID is permanently registered in /admins/{uid}
            try {
              await setDoc(adminRef, {
                uid: user.uid,
                email: clampStr(normalizedEmail, FIELD_LIMITS.EMAIL_MAX),
                displayName: clampStr(
                  user.displayName || normalizedEmail.split('@')[0] || 'System Admin',
                  FIELD_LIMITS.NAME_MAX
                ),
                createdAt: serverTimestamp(),
              });
            } catch {
              // Non-blocking: bootstrapped email rule still authorizes access
            }
          }
        } catch {
          // Not an admin or unable to read /admins/{uid}
        }
      }

      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      let loadedProfile: UserProfile | null = null;

      if (userSnap.exists()) {
        loadedProfile = { id: userSnap.id, ...userSnap.data() } as UserProfile;
        if (!adminFlag && user.emailVerified && loadedProfile.role === 'super_admin') {
          adminFlag = true;
        }
      } else if (user.emailVerified) {
        const defaultRole: UserRole = adminFlag ? 'super_admin' : 'shop_owner';
        const newProfileData = {
          uid: user.uid,
          email: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
          displayName: clampStr(
            user.displayName || (user.email ? user.email.split('@')[0] : 'User'),
            FIELD_LIMITS.NAME_MAX
          ),
          phone: clampStr(user.phoneNumber || '', FIELD_LIMITS.PHONE_MAX),
          role: defaultRole,
          tenantId: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, newProfileData);
        const refetch = await getDoc(userRef);
        if (refetch.exists()) {
          loadedProfile = { id: refetch.id, ...refetch.data() } as UserProfile;
        }
      }

      setIsSuperAdmin(adminFlag);

      // Auto-accept a pending invitation code if user just finished signing in / verifying email
      let storedInvite = '';
      try {
        storedInvite = (sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY) || '').trim();
      } catch {
        storedInvite = '';
      }
      if (storedInvite && user.emailVerified) {
        try {
          await claimStaffInvite(storedInvite);
          setPendingInviteCode('');
          const updatedSnap = await getDoc(userRef);
          if (updatedSnap.exists()) {
            loadedProfile = { id: updatedSnap.id, ...updatedSnap.data() } as UserProfile;
          }
        } catch (inviteErr) {
          // Keep storedInvite cleared only if definitively dead; leave error visible when user opens invite UI
          console.warn('Auto-claim pending invite did not complete:', inviteErr);
        }
      }

      setProfile(loadedProfile);

      // Keep phoneLoginIndex synchronized for verified users who have a phone number saved
      if (user.emailVerified && user.email && loadedProfile?.phone) {
        const normPhone = normalizeLoginPhone(loadedProfile.phone);
        if (normPhone) {
          syncPhoneLoginIndex(user.uid, user.email, normPhone).catch(() => {
            // Non-blocking background backfill
          });
        }
      }

      // Load all shops where this user is owner or active staff (enables multi-shop switching)
      const shops = user.emailVerified ? await listAuthorizedShopsForUser(user.uid, loadedProfile) : [];
      setAuthorizedShops(shops);

      let activeTenantId = loadedProfile?.tenantId || '';
      let resolvedTenant: Tenant | null = null;
      let resolvedEmployee: Employee | null = null;

      if (activeTenantId) {
        try {
          const tenantSnap = await getDoc(doc(db, 'tenants', activeTenantId));
          if (tenantSnap.exists()) {
            const loadedTenant = { id: tenantSnap.id, ...tenantSnap.data() } as Tenant;
            if (loadedTenant.ownerId === user.uid || adminFlag) {
              resolvedTenant = loadedTenant;
              resolvedEmployee = null;
            } else {
              // Strictly verify staff is STILL active (revoked/suspended staff MUST be denied!)
              try {
                const empSnap = await getDoc(
                  doc(db, 'tenants', loadedTenant.id, 'employees', user.uid)
                );
                if (empSnap.exists()) {
                  const empData = { id: empSnap.id, ...empSnap.data() } as Employee;
                  if (empData.isActive) {
                    resolvedTenant = loadedTenant;
                    resolvedEmployee = empData;
                  }
                }
              } catch {
                // Access revoked or denied
              }
            }
          }
        } catch {
          // Cross-tenant or revoked access denied by rules
        }
      }

      // If previously active shop was revoked/deleted, fall back cleanly to another authorized shop if any
      if (!resolvedTenant && shops.length > 0 && loadedProfile?.role !== 'customer') {
        const fallback = shops[0];
        try {
          const tSnap = await getDoc(doc(db, 'tenants', fallback.tenantId));
          if (tSnap.exists()) {
            const fbTenant = { id: tSnap.id, ...tSnap.data() } as Tenant;
            if (fbTenant.ownerId === user.uid) {
              resolvedTenant = fbTenant;
              resolvedEmployee = null;
            } else {
              const empSnap = await getDoc(doc(db, 'tenants', fbTenant.id, 'employees', user.uid));
              if (empSnap.exists() && (empSnap.data() as Employee).isActive) {
                resolvedTenant = fbTenant;
                resolvedEmployee = { id: empSnap.id, ...empSnap.data() } as Employee;
              }
            }
          }
        } catch {
          // Ignore
        }
      }

      setTenant(resolvedTenant);
      setEmployeeRecord(resolvedEmployee);

      if (user.emailVerified) {
        const ownReqs = await listMyOwnershipTransferRequests(user.uid).catch(() => []);
        setMyOwnershipRequests(ownReqs);
      } else {
        setMyOwnershipRequests([]);
      }
    } catch (err) {
      console.error('Error loading account state:', err);
    } finally {
      setLoadingContext(false);
    }
  }, [setPendingInviteCode]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      await loadAccountState(user);
    });
    return unsub;
  }, [loadAccountState]);

  const refreshAccount = useCallback(async () => {
    if (auth.currentUser) {
      await auth.currentUser.reload();
      setFirebaseUser(auth.currentUser);
      await loadAccountState(auth.currentUser);
    }
  }, [loadAccountState]);

  const switchShop = useCallback(
    async (targetTenantId: string) => {
      if (!auth.currentUser) throw new Error('Not signed in');
      const target = authorizedShops.find((s) => s.tenantId === targetTenantId);
      if (!target) {
        throw new Error('You do not have active access to that shop.');
      }
      await switchUserActiveTenant(
        target.tenantId,
        target.accessRole,
        authorizedShops.map((s) => s.tenantId)
      );
      await loadAccountState(auth.currentUser);
    },
    [authorizedShops, loadAccountState]
  );

  const signInGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const signInEmail = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const signInWithEmailOrPhone = async (identifier: string, password: string) => {
    const resolved = await resolveLoginIdentifierToEmail(identifier);
    await signInWithEmailAndPassword(auth, resolved.email, password);
  };

  const registerEmail = async (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    role: 'shop_owner' | 'shop_staff' | 'customer';
  }) => {
    const rawPhone = params.phone.trim();
    const normalizedPhone = rawPhone ? normalizeLoginPhone(rawPhone) : '';
    if (rawPhone && !normalizedPhone) {
      throw new Error(
        'Please enter a valid mobile phone number (e.g. 0712 345 678 or +255 712 345 678).'
      );
    }
    if (normalizedPhone) {
      const availability = await checkPhoneAvailability(normalizedPhone);
      if (!availability.available) {
        throw new Error(
          'This mobile phone number is already registered to an existing account. Please sign in instead.'
        );
      }
    }

    const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
    await updateProfile(cred.user, { displayName: params.displayName.trim() });
    await sendEmailVerification(cred.user);
    if (cred.user.emailVerified) {
      await setDoc(doc(db, 'users', cred.user.uid), {
        uid: cred.user.uid,
        email: clampStr(params.email.trim(), FIELD_LIMITS.EMAIL_MAX),
        displayName: clampStr(params.displayName.trim(), FIELD_LIMITS.NAME_MAX),
        phone: clampStr(normalizedPhone || rawPhone, FIELD_LIMITS.PHONE_MAX),
        role: params.role,
        tenantId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (normalizedPhone) {
        await syncPhoneLoginIndex(cred.user.uid, params.email.trim(), normalizedPhone).catch(() => {});
      }
    }
  };

  const sendResetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const sendPasswordResetByIdentifier = async (identifier: string) => {
    const resolved = await resolveLoginIdentifierToEmail(identifier);
    await sendPasswordResetEmail(auth, resolved.email);
    return {
      maskedEmail: resolved.maskedEmail || maskEmailAddress(resolved.email),
      usedPhone: resolved.type === 'phone',
    };
  };

  const resendVerificationEmail = async () => {
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
    }
  };

  const enterSupportAccess = async (
    targetTenant: Tenant,
    reason: string,
    restrictedInvestigation: boolean
  ) => {
    if (!isSuperAdmin || !firebaseUser) {
      throw new Error('Only Platform Super Admins can start Support Access sessions.');
    }
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      throw new Error('Please enter a clear support reason (at least 5 characters).');
    }
    const sessionId = await startSupportAccessSession({
      tenant: targetTenant,
      reason: cleanReason,
      restrictedInvestigation,
    });
    setSupportSession({
      sessionId,
      tenant: targetTenant,
      reason: cleanReason,
      restrictedInvestigation,
      startedAtIso: new Date().toISOString(),
    });
  };

  const exitSupportAccess = async () => {
    if (!supportSession) return;
    const current = supportSession;
    setSupportSession(null);
    try {
      await endSupportAccessSession(
        current.sessionId,
        `Support session on ${current.tenant.name} closed cleanly by Super Admin.`
      );
    } catch {
      // Session state already cleared locally
    }
  };

  const signOut = async () => {
    if (supportSession) {
      await exitSupportAccess();
    }
    await firebaseSignOut(auth);
  };

  const effectiveTenant = supportSession ? supportSession.tenant : tenant;
  const isTenantOwner = Boolean(
    effectiveTenant && firebaseUser && (effectiveTenant.ownerId === firebaseUser.uid || Boolean(supportSession))
  );
  const canApproveOwnershipTransfers = isAuthorizedSystemAdminIdentity({
    uid: firebaseUser?.uid,
    email: firebaseUser?.email,
    emailVerified: firebaseUser?.emailVerified,
  });
  // Strict separation: ONLY Shop Owner & Super Admin can view buying prices, stock valuation at cost, and profit
  const canViewAdminFinancials = isSuperAdmin || isTenantOwner;

  const isSubscriptionExpired = Boolean(
    tenant &&
      (tenant.subscriptionStatus === 'expired' ||
        tenant.subscriptionStatus === 'suspended' ||
        isTimestampExpired(tenant.subscriptionExpiresAt))
  );

  const permissions: StaffPermissions = isSuperAdmin || isTenantOwner
    ? OWNER_FULL_PERMISSIONS
    : employeeRecord && employeeRecord.isActive
      ? {
          canViewDashboard: employeeRecord.canViewDashboard ?? true,
          canManageSales: employeeRecord.canManageSales,
          canManageOrders: employeeRecord.canManageOrders ?? employeeRecord.canManageSales,
          canManageMarketplace: employeeRecord.canManageMarketplace ?? false,
          canManageInventory: employeeRecord.canManageInventory,
          canManageExpenses: employeeRecord.canManageExpenses,
          canManageCustomers: employeeRecord.canManageCustomers,
          canManageSms: employeeRecord.canManageSms ?? employeeRecord.canManageCustomers,
          canManageFollowUps: employeeRecord.canManageFollowUps ?? employeeRecord.canManageCustomers,
          canManageDebts: employeeRecord.canManageDebts,
          canManageSavings: employeeRecord.canManageSavings ?? false,
          canManageSuppliers: employeeRecord.canManageSuppliers ?? false,
          canViewReports: employeeRecord.canViewReports,
          canManageTeam: employeeRecord.canManageTeam ?? false,
          canViewAuditTrail: employeeRecord.canViewAuditTrail ?? false,
          canManageSettings: employeeRecord.canManageSettings ?? false,
          canManagePatients: employeeRecord.canManagePatients ?? false,
          canManageTriage: employeeRecord.canManageTriage ?? false,
          canManageConsultations: employeeRecord.canManageConsultations ?? false,
          canManageLab: employeeRecord.canManageLab ?? false,
          canManageDental: employeeRecord.canManageDental ?? false,
          canManageRadiology: employeeRecord.canManageRadiology ?? false,
          canManagePrescriptions: employeeRecord.canManagePrescriptions ?? false,
          canManageInpatient: employeeRecord.canManageInpatient ?? false,
          canManageInsurance: employeeRecord.canManageInsurance ?? false,
          canManageMedicalCatalogue: employeeRecord.canManageMedicalCatalogue ?? false,
        }
      : EMPTY_PERMISSIONS;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        tenant: effectiveTenant,
        employeeRecord,
        authorizedShops,
        myOwnershipRequests,
        pendingInviteCode,
        setPendingInviteCode,
        pendingOwnershipClaim,
        setPendingOwnershipClaim,
        refreshMyOwnershipRequests,
        switchShop,
        isSuperAdmin,
        canApproveOwnershipTransfers,
        isTenantOwner,
        canViewAdminFinancials,
        isSubscriptionExpired,
        permissions,
        authReady,
        loadingContext,
        supportSession,
        enterSupportAccess,
        exitSupportAccess,
        refreshAccount,
        signInGoogle,
        signInEmail,
        signInWithEmailOrPhone,
        registerEmail,
        sendResetPassword,
        sendPasswordResetByIdentifier,
        resendVerificationEmail,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
