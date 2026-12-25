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
import { clampStr, isTimestampExpired } from '../lib/format';
import {
  FIELD_LIMITS,
  type Employee,
  type StaffPermissions,
  type Tenant,
  type UserProfile,
  type UserRole,
} from '../types/erp';

const BOOTSTRAPPED_ADMIN_EMAIL = 'mzakiruramadhan95@gmail.com';

const OWNER_FULL_PERMISSIONS: StaffPermissions = {
  canViewDashboard: true,
  canManageSales: true,
  canManageOrders: true,
  canManageMarketplace: true,
  canManageInventory: true,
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
};

const EMPTY_PERMISSIONS: StaffPermissions = {
  canViewDashboard: false,
  canManageSales: false,
  canManageOrders: false,
  canManageMarketplace: false,
  canManageInventory: false,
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
};

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  tenant: Tenant | null;
  employeeRecord: Employee | null;
  isSuperAdmin: boolean;
  isTenantOwner: boolean;
  canViewAdminFinancials: boolean;
  isSubscriptionExpired: boolean;
  permissions: StaffPermissions;
  authReady: boolean;
  loadingContext: boolean;
  refreshAccount: () => Promise<void>;
  signInGoogle: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    role: 'shop_owner' | 'shop_staff' | 'customer';
  }) => Promise<void>;
  sendResetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [employeeRecord, setEmployeeRecord] = useState<Employee | null>(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [loadingContext, setLoadingContext] = useState(true);

  const loadAccountState = useCallback(async (user: User | null) => {
    if (!user) {
      setProfile(null);
      setTenant(null);
      setEmployeeRecord(null);
      setIsSuperAdmin(false);
      setLoadingContext(false);
      return;
    }

    setLoadingContext(true);
    try {
      let adminFlag =
        user.emailVerified &&
        (user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

      if (!adminFlag && user.emailVerified) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', user.uid));
          if (adminSnap.exists()) adminFlag = true;
        } catch {
          // Not an admin
        }
      }
      setIsSuperAdmin(adminFlag);

      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      let loadedProfile: UserProfile | null = null;

      if (userSnap.exists()) {
        loadedProfile = { id: userSnap.id, ...userSnap.data() } as UserProfile;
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

      setProfile(loadedProfile);

      if (loadedProfile?.tenantId) {
        const tenantSnap = await getDoc(doc(db, 'tenants', loadedProfile.tenantId));
        if (tenantSnap.exists()) {
          const loadedTenant = { id: tenantSnap.id, ...tenantSnap.data() } as Tenant;
          setTenant(loadedTenant);

          if (loadedTenant.ownerId !== user.uid) {
            try {
              const empSnap = await getDoc(
                doc(db, 'tenants', loadedTenant.id, 'employees', user.uid)
              );
              if (empSnap.exists()) {
                setEmployeeRecord({ id: empSnap.id, ...empSnap.data() } as Employee);
              } else {
                setEmployeeRecord(null);
              }
            } catch {
              setEmployeeRecord(null);
            }
          } else {
            setEmployeeRecord(null);
          }
        } else {
          setTenant(null);
          setEmployeeRecord(null);
        }
      } else {
        setTenant(null);
        setEmployeeRecord(null);
      }
    } catch (err) {
      console.error('Error loading account state:', err);
    } finally {
      setLoadingContext(false);
    }
  }, []);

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

  const signInGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const signInEmail = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const registerEmail = async (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    role: 'shop_owner' | 'shop_staff' | 'customer';
  }) => {
    const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
    await updateProfile(cred.user, { displayName: params.displayName.trim() });
    await sendEmailVerification(cred.user);
    if (cred.user.emailVerified) {
      await setDoc(doc(db, 'users', cred.user.uid), {
        uid: cred.user.uid,
        email: clampStr(params.email.trim(), FIELD_LIMITS.EMAIL_MAX),
        displayName: clampStr(params.displayName.trim(), FIELD_LIMITS.NAME_MAX),
        phone: clampStr(params.phone.trim(), FIELD_LIMITS.PHONE_MAX),
        role: params.role,
        tenantId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  };

  const sendResetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const resendVerificationEmail = async () => {
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
    }
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  const isTenantOwner = Boolean(tenant && firebaseUser && tenant.ownerId === firebaseUser.uid);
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
        }
      : EMPTY_PERMISSIONS;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        tenant,
        employeeRecord,
        isSuperAdmin,
        isTenantOwner,
        canViewAdminFinancials,
        isSubscriptionExpired,
        permissions,
        authReady,
        loadingContext,
        refreshAccount,
        signInGoogle,
        signInEmail,
        registerEmail,
        sendResetPassword,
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
