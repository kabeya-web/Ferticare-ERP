import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider } from '../lib/firebase';
import {
  checkPhoneAvailability,
  claimStaffInvite,
  endSupportAccessSession,
  isTransientFirestoreError,
  listAuthorizedShopsForUser,
  listMyOwnershipTransferRequests,
  recordSupportSessionAction,
  resolveLoginIdentifierToEmail,
  setActiveSupportSessionTracker,
  startSupportAccessSession,
  switchUserActiveTenant,
  syncPhoneLoginIndex,
  type AuthorizedShopSummary,
} from '../lib/firestoreService';
import { clampStr, isTimestampExpired, maskEmailAddress, normalizeLoginPhone } from '../lib/format';
import {
  FIELD_LIMITS,
  type BusinessType,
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

const OWNER_FULL_PERMISSIONS: StaffPermissions = FULL_OWNER_PERMISSIONS;
const EMPTY_PERMISSIONS: StaffPermissions = EMPTY_STAFF_PERMISSIONS;

const PENDING_INVITE_STORAGE_KEY = 'ferticare_pending_invite_code';
const PENDING_OWNERSHIP_CLAIM_KEY = 'ferticare_pending_ownership_claim';
const PENDING_REG_INTENT_PREFIX = 'ferticare_pending_reg_intent_';
const LAST_VERIFIED_TENANT_PREFIX = 'ferticare_last_tenant_';

export type StaffAccessState = 'none' | 'active' | 'inactive' | 'unassigned';
export type WorkspaceScope = 'single_shop' | 'all_shops';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  tenant: Tenant | null;
  employeeRecord: Employee | null;
  authorizedShops: AuthorizedShopSummary[];
  ownedShops: AuthorizedShopSummary[];
  workspaceScope: WorkspaceScope;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
  enterAllShopsMode: () => void;
  refreshAuthorizedShops: () => Promise<void>;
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
  contextResolvedForUid: string | null;
  contextError: string | null;
  staffAccessState: StaffAccessState;
  retryLoadAccount: () => Promise<void>;
  supportSession: ActiveSupportSession | null;
  enterSupportAccess: (targetTenant: Tenant, reason: string, restrictedInvestigation: boolean) => Promise<void>;
  exitSupportAccess: () => Promise<void>;
  recordSupportAction: (actionLabel: string, details?: string) => Promise<void>;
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
    businessType?: BusinessType;
  }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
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
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        const queryInvite = (url.searchParams.get('invite') || '').trim();
        if (queryInvite) {
          sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, queryInvite);
          url.searchParams.delete('invite');
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          return queryInvite;
        }
      }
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
  const [contextResolvedForUid, setContextResolvedForUid] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [staffAccessState, setStaffAccessState] = useState<StaffAccessState>('none');
  const [supportSession, setSupportSession] = useState<ActiveSupportSession | null>(null);
  const [workspaceScope, setWorkspaceScopeState] = useState<WorkspaceScope>('single_shop');
  const loadSeqRef = useRef(0);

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

  const loadAccountState = useCallback(async (user: User | null, attempt = 0): Promise<void> => {
    const seq = attempt === 0 ? ++loadSeqRef.current : loadSeqRef.current;

    if (!user) {
      setProfile(null);
      setTenant(null);
      setEmployeeRecord(null);
      setAuthorizedShops([]);
      setMyOwnershipRequests([]);
      setIsSuperAdmin(false);
      setStaffAccessState('none');
      setWorkspaceScopeState('single_shop');
      setContextError(null);
      setContextResolvedForUid(null);
      setLoadingContext(false);
      return;
    }

    setLoadingContext(true);
    setContextError(null);

    // Unverified accounts do not run verified Firestore reads yet
    if (!user.emailVerified) {
      if (seq !== loadSeqRef.current) return;
      setProfile(null);
      setTenant(null);
      setEmployeeRecord(null);
      setAuthorizedShops([]);
      setMyOwnershipRequests([]);
      setIsSuperAdmin(false);
      setStaffAccessState('none');
      setContextError(null);
      setContextResolvedForUid(user.uid);
      setLoadingContext(false);
      return;
    }

    // CRITICAL FIX: Ensure the Firebase JWT ID token actually carries email_verified == true
    // before running any Firestore queries (prevents Missing or insufficient permissions after verification).
    try {
      const tokenResult = await user.getIdTokenResult();
      if (tokenResult?.claims?.email_verified !== true) {
        await user.getIdToken(true);
      }
    } catch {
      await user.getIdToken(true).catch(() => {});
    }

    try {
      let adminFlag = false;

      // 1. Verify System Admin registry (/admins/{uid}) — database-backed RBAC (no hardcoded emails/UIDs)
      const adminRef = doc(db, 'admins', user.uid);
      try {
        const adminSnap = await getDoc(adminRef);
        if (adminSnap.exists()) {
          adminFlag = true;
        }
      } catch (adminErr) {
        if (isTransientFirestoreError(adminErr)) {
          throw adminErr;
        }
      }

      // 2. Fetch existing user profile (/users/{uid}) — MUST NOT silently fail!
      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      let loadedProfile: UserProfile | null = null;

      if (userSnap.exists()) {
        loadedProfile = { id: userSnap.id, ...userSnap.data() } as UserProfile;
        if (!adminFlag && loadedProfile.role === 'super_admin') {
          adminFlag = true;
        }
      }

      // 3. Auto-accept a pending invitation code if user just finished signing in / verifying email
      let storedInvite = '';
      try {
        storedInvite = (sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY) || '').trim();
      } catch {
        storedInvite = '';
      }
      if (storedInvite) {
        try {
          await claimStaffInvite(storedInvite);
          setPendingInviteCode('');
          const updatedSnap = await getDoc(userRef);
          if (updatedSnap.exists()) {
            loadedProfile = { id: updatedSnap.id, ...updatedSnap.data() } as UserProfile;
          }
        } catch (inviteErr) {
          console.warn('Auto-claim pending invite did not complete:', inviteErr);
        }
      }

      // 4. Load remembered last verified tenant preference for this UID (hint only; always verified against Firestore)
      let rememberedTenantId = '';
      try {
        rememberedTenantId = (localStorage.getItem(`${LAST_VERIFIED_TENANT_PREFIX}${user.uid}`) || '').trim();
      } catch {
        rememberedTenantId = '';
      }

      // 5. Discover ALL shops where this user is owner or active staff — MUST NOT swallow DB errors!
      const extraCandidates = rememberedTenantId ? [rememberedTenantId] : [];
      const shops = await listAuthorizedShopsForUser(user.uid, loadedProfile, extraCandidates);

      // 6. Create initial profile ONLY if /users/{uid} genuinely does not exist yet (never overwrites existing roles!)
      if (!loadedProfile) {
        let pendingIntent: {
          role?: UserRole;
          phone?: string;
          displayName?: string;
          businessType?: string;
        } | null = null;
        try {
          const rawIntent = localStorage.getItem(`${PENDING_REG_INTENT_PREFIX}${user.uid}`);
          if (rawIntent) {
            pendingIntent = JSON.parse(rawIntent) as {
              role?: UserRole;
              phone?: string;
              displayName?: string;
              businessType?: string;
            };
          }
        } catch {
          pendingIntent = null;
        }

        const ownedShop = shops.find((s) => s.accessRole === 'shop_owner');
        const staffShop = shops.find((s) => s.accessRole === 'shop_staff');
        const initialRole: UserRole = adminFlag
          ? 'super_admin'
          : ownedShop
            ? 'shop_owner'
            : staffShop
              ? 'shop_staff'
              : pendingIntent?.role === 'customer' || pendingIntent?.role === 'shop_staff' || pendingIntent?.role === 'shop_owner'
                ? pendingIntent.role
                : 'shop_owner';

        const newProfileData = {
          uid: user.uid,
          email: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
          displayName: clampStr(
            pendingIntent?.displayName || user.displayName || (user.email ? user.email.split('@')[0] : 'User'),
            FIELD_LIMITS.NAME_MAX
          ),
          phone: clampStr(pendingIntent?.phone || user.phoneNumber || '', FIELD_LIMITS.PHONE_MAX),
          role: initialRole,
          tenantId: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, newProfileData);
        try {
          // Preserve businessType for first-time shop_owner onboarding so Pharmacy registrations stay Pharmacy
          if (initialRole === 'shop_owner' && !ownedShop && pendingIntent?.businessType) {
            localStorage.setItem(
              `${PENDING_REG_INTENT_PREFIX}${user.uid}`,
              JSON.stringify({
                businessType: pendingIntent.businessType,
                phone: pendingIntent.phone || '',
              })
            );
          } else {
            localStorage.removeItem(`${PENDING_REG_INTENT_PREFIX}${user.uid}`);
          }
        } catch {
          // ignore
        }
        const refetch = await getDoc(userRef);
        if (refetch.exists()) {
          loadedProfile = { id: refetch.id, ...refetch.data() } as UserProfile;
        }
      }

      // 7. Keep phoneLoginIndex synchronized for verified users who have a phone number saved
      if (user.email && loadedProfile?.phone) {
        const normPhone = normalizeLoginPhone(loadedProfile.phone);
        if (normPhone) {
          syncPhoneLoginIndex(user.uid, user.email, normPhone).catch(() => {
            // Non-blocking background backfill
          });
        }
      }

      // 8. Resolve active tenant & staff record in strict priority order:
      //    (a) profile.tenantId (existing verified association)
      //    (b) rememberedTenantId (returning user preference, only if verified in authorized shops)
      //    (c) owned shop(s)
      //    (d) active staff shop(s)
      const orderedCandidateTenantIds = Array.from(
        new Set([
          ...(loadedProfile?.tenantId ? [loadedProfile.tenantId] : []),
          ...(rememberedTenantId && shops.some((s) => s.tenantId === rememberedTenantId)
            ? [rememberedTenantId]
            : []),
          ...shops.filter((s) => s.accessRole === 'shop_owner').map((s) => s.tenantId),
          ...shops.filter((s) => s.accessRole === 'shop_staff').map((s) => s.tenantId),
        ])
      ).filter(Boolean);

      let resolvedTenant: Tenant | null = null;
      let resolvedEmployee: Employee | null = null;
      let sawInactiveStaffRecord = false;

      for (const candidateId of orderedCandidateTenantIds) {
        try {
          const tenantSnap = await getDoc(doc(db, 'tenants', candidateId));
          if (!tenantSnap.exists()) continue;
          const loadedTenant = { id: tenantSnap.id, ...tenantSnap.data() } as Tenant;

          if (loadedTenant.ownerId === user.uid || adminFlag) {
            resolvedTenant = loadedTenant;
            resolvedEmployee = null;
            break;
          }

          // Strictly verify staff is STILL active (revoked/suspended staff MUST NOT enter shop data!)
          try {
            const empSnap = await getDoc(
              doc(db, 'tenants', loadedTenant.id, 'employees', user.uid)
            );
            if (empSnap.exists()) {
              const empData = { id: empSnap.id, ...empSnap.data() } as Employee;
              if (empData.isActive) {
                resolvedTenant = loadedTenant;
                resolvedEmployee = empData;
                break;
              } else {
                sawInactiveStaffRecord = true;
              }
            }
          } catch (empErr) {
            if (isTransientFirestoreError(empErr)) {
              throw empErr;
            }
            // Genuine permission-denied means no active staff membership on this tenant
          }
        } catch (tErr) {
          if (isTransientFirestoreError(tErr)) {
            throw tErr;
          }
          // Genuine permission-denied / not-found for a stale tenant ID — continue checking remaining candidates
        }
      }

      // 9. Self-heal stale or missing tenantId on /users/{uid} for returning owners/staff WITHOUT overwriting super_admin role
      if (resolvedTenant && loadedProfile) {
        const shouldPersistTenantLink =
          loadedProfile.tenantId !== resolvedTenant.id &&
          !adminFlag &&
          (resolvedTenant.ownerId === user.uid || Boolean(resolvedEmployee?.isActive));

        if (shouldPersistTenantLink) {
          const targetRole: 'shop_owner' | 'shop_staff' =
            resolvedTenant.ownerId === user.uid ? 'shop_owner' : 'shop_staff';
          const mergedIds = Array.from(
            new Set([
              resolvedTenant.id,
              ...shops.map((s) => s.tenantId),
              ...(Array.isArray(loadedProfile.authorizedTenantIds) ? loadedProfile.authorizedTenantIds : []),
            ])
          ).slice(0, 50);

          await updateDoc(userRef, {
            role: targetRole,
            tenantId: resolvedTenant.id,
            authorizedTenantIds: mergedIds,
            updatedAt: serverTimestamp(),
          }).catch((syncErr) => {
            const syncCode = String((syncErr as { code?: string })?.code || '');
            if (syncCode === 'permission-denied') {
              console.warn('[AuthContext] Unable to sync active tenantId on user profile (permission-denied).');
            }
          });

          loadedProfile = {
            ...loadedProfile,
            role: targetRole,
            tenantId: resolvedTenant.id,
            authorizedTenantIds: mergedIds,
          };
        }

        try {
          localStorage.setItem(`${LAST_VERIFIED_TENANT_PREFIX}${user.uid}`, resolvedTenant.id);
        } catch {
          // ignore storage errors
        }
      }

      const nextStaffAccessState: StaffAccessState = resolvedEmployee?.isActive
        ? 'active'
        : loadedProfile?.role === 'shop_staff'
          ? sawInactiveStaffRecord
            ? 'inactive'
            : 'unassigned'
          : 'none';

      const ownReqs = await listMyOwnershipTransferRequests(user.uid).catch(() => []);

      if (seq !== loadSeqRef.current) return;

      setIsSuperAdmin(adminFlag);
      setProfile(loadedProfile);
      setAuthorizedShops(shops);
      setTenant(resolvedTenant);
      setEmployeeRecord(resolvedEmployee);
      setStaffAccessState(nextStaffAccessState);
      setMyOwnershipRequests(ownReqs);
      setContextError(null);
      setContextResolvedForUid(user.uid);
      setLoadingContext(false);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;

      // Retry once automatically on transient network/token errors before showing retry UI
      if (attempt === 0) {
        const code = String((err as { code?: string })?.code || '').toLowerCase();
        if (isTransientFirestoreError(err) || code === 'permission-denied') {
          await new Promise((resolve) => window.setTimeout(resolve, 600));
          if (seq !== loadSeqRef.current) return;
          if (code === 'unauthenticated' || code === 'permission-denied') {
            await user.getIdToken(true).catch(() => {});
          }
          return loadAccountState(user, 1);
        }
      }

      console.error('Error verifying user account and workspace:', err);
      const rawMsg = err instanceof Error ? err.message : 'Unable to connect to the database.';
      setContextError(
        rawMsg.includes('offline')
          ? 'Your device appears to be offline or unable to reach the FertiCare database. Check your internet connection and retry.'
          : `Could not verify your existing workspace records (${rawMsg}). Please retry.`
      );
      setContextResolvedForUid(null);
      setLoadingContext(false);
    }
  }, [setPendingInviteCode]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        // Immediately lock loading state BEFORE committing firebaseUser so App never flashes onboarding
        setLoadingContext(true);
        setContextError(null);
        setContextResolvedForUid(null);
      }
      setFirebaseUser(user);
      setAuthReady(true);
      await loadAccountState(user);
    });
    return unsub;
  }, [loadAccountState]);

  const refreshAccount = useCallback(async () => {
    if (auth.currentUser) {
      setLoadingContext(true);
      setContextError(null);
      setContextResolvedForUid(null);
      await auth.currentUser.reload();
      // Force-refresh ID token so Firestore rules receive updated email_verified & auth claims immediately
      await auth.currentUser.getIdToken(true).catch(() => {});
      setFirebaseUser(auth.currentUser);
      await loadAccountState(auth.currentUser);
    }
  }, [loadAccountState]);

  const retryLoadAccount = useCallback(async () => {
    if (auth.currentUser) {
      setLoadingContext(true);
      setContextError(null);
      setContextResolvedForUid(null);
      await auth.currentUser.getIdToken(true).catch(() => {});
      await loadAccountState(auth.currentUser);
    }
  }, [loadAccountState]);

  const setWorkspaceScope = useCallback((scope: WorkspaceScope) => {
    setWorkspaceScopeState(scope);
  }, []);

  const enterAllShopsMode = useCallback(() => {
    setWorkspaceScopeState('all_shops');
  }, []);

  const refreshAuthorizedShops = useCallback(async () => {
    if (!auth.currentUser || !auth.currentUser.emailVerified) return;
    const shops = await listAuthorizedShopsForUser(auth.currentUser.uid, profile);
    setAuthorizedShops(shops);
  }, [profile]);

  const switchShop = useCallback(
    async (targetTenantId: string) => {
      if (!auth.currentUser) throw new Error('Not signed in');
      let currentShops = authorizedShops;
      let target = currentShops.find((s) => s.tenantId === targetTenantId);
      if (!target) {
        currentShops = await listAuthorizedShopsForUser(auth.currentUser.uid, profile, [targetTenantId]);
        setAuthorizedShops(currentShops);
        target = currentShops.find((s) => s.tenantId === targetTenantId);
      }
      if (!target) {
        throw new Error('You do not have active access to that shop.');
      }
      try {
        localStorage.setItem(`${LAST_VERIFIED_TENANT_PREFIX}${auth.currentUser.uid}`, target.tenantId);
      } catch {
        // ignore storage errors
      }
      setWorkspaceScopeState('single_shop');
      await switchUserActiveTenant(
        target.tenantId,
        target.accessRole,
        currentShops.map((s) => s.tenantId)
      );
      await loadAccountState(auth.currentUser);
    },
    [authorizedShops, loadAccountState, profile]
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
    businessType?: BusinessType;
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
    // Persist the chosen registration role, phone & businessType so they are preserved once email verification finishes
    try {
      localStorage.setItem(
        `${PENDING_REG_INTENT_PREFIX}${cred.user.uid}`,
        JSON.stringify({
          role: params.role,
          phone: normalizedPhone || rawPhone,
          displayName: params.displayName.trim(),
          businessType: params.businessType || 'pharmacy',
        })
      );
    } catch {
      // ignore storage errors
    }
    await sendEmailVerification(cred.user);
    if (cred.user.emailVerified) {
      await cred.user.getIdToken(true).catch(() => {});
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

  const changePassword = async (currentPassword: string, newPassword: string) => {
    const user = auth.currentUser;
    if (!user || !user.email) {
      throw new Error('You must be signed in with an email account to change your password.');
    }
    if (newPassword.length < 6) {
      throw new Error('New password must be at least 6 characters long.');
    }
    const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
    if (!hasPasswordProvider) {
      await sendPasswordResetEmail(auth, user.email);
      throw new Error(
        `Your account uses Google Sign-In. We sent a password setup link to ${user.email} so you can also sign in with email & password.`
      );
    }
    if (!currentPassword.trim()) {
      throw new Error('Please enter your current password.');
    }
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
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
    setActiveSupportSessionTracker({ sessionId, tenantId: targetTenant.id });
  };

  const recordSupportAction = async (actionLabel: string, details?: string) => {
    if (!supportSession || !isSuperAdmin) return;
    await recordSupportSessionAction(supportSession.sessionId, actionLabel, details);
  };

  const exitSupportAccess = async () => {
    if (!supportSession) return;
    const current = supportSession;
    setSupportSession(null);
    setActiveSupportSessionTracker(null);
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
    setActiveSupportSessionTracker(null);
    await firebaseSignOut(auth);
  };

  const effectiveTenant = supportSession ? supportSession.tenant : tenant;
  const liveTenantId = effectiveTenant?.id || '';
  const [subscriptionClockMs, setSubscriptionClockMs] = useState(() => Date.now());

  // Real-time Firestore listener so any System Admin subscription date, package, or status change
  // immediately updates the shop owner's & staff's dashboard and access without reloading.
  useEffect(() => {
    if (!firebaseUser || !liveTenantId) return;
    const tenantRef = doc(db, 'tenants', liveTenantId);
    const unsub = onSnapshot(
      tenantRef,
      (snap) => {
        if (!snap.exists()) return;
        const freshTenant = { id: snap.id, ...(snap.data() as Omit<Tenant, 'id'>) };
        setTenant((prev) => (prev && prev.id === snap.id ? freshTenant : prev));
        setSupportSession((prev) =>
          prev && prev.tenant.id === snap.id ? { ...prev, tenant: freshTenant } : prev
        );
        setAuthorizedShops((prev) =>
          prev.map((s) =>
            s.tenantId === snap.id
              ? {
                  ...s,
                  name: freshTenant.name || s.name,
                  businessType: freshTenant.businessType || s.businessType,
                  address: freshTenant.address || '',
                  region: freshTenant.region || '',
                  district: freshTenant.district || '',
                  currency: freshTenant.currency || 'TZS',
                  shopStatus: freshTenant.shopStatus || 'active',
                  subscriptionStatus: freshTenant.subscriptionStatus || 'trial',
                  subscriptionPlanId: freshTenant.subscriptionPlanId || '',
                  subscriptionPlanName: freshTenant.subscriptionPlanName || 'Free Trial',
                  subscriptionExpiresAt: freshTenant.subscriptionExpiresAt,
                  isSubscriptionExpired: Boolean(
                    freshTenant.subscriptionStatus === 'expired' ||
                      freshTenant.subscriptionStatus === 'suspended' ||
                      isTimestampExpired(freshTenant.subscriptionExpiresAt)
                  ),
                  tenant: freshTenant,
                }
              : s
          )
        );
        setSubscriptionClockMs(Date.now());
      },
      () => {
        // Ignore transient snapshot errors; manual refresh still works
      }
    );
    return () => unsub();
  }, [firebaseUser, liveTenantId]);

  // Automatic real-time expiry enforcement timer: checks every 15s and schedules an exact tick
  // at subscriptionExpiresAt (when within 24h) so expired shops are immediately restricted.
  const tenantExpiryMs = effectiveTenant?.subscriptionExpiresAt?.toDate
    ? effectiveTenant.subscriptionExpiresAt.toDate().getTime()
    : 0;
  useEffect(() => {
    if (!effectiveTenant || !tenantExpiryMs) return;
    const intervalId = window.setInterval(() => {
      setSubscriptionClockMs(Date.now());
    }, 15_000);
    const msUntilExpiry = tenantExpiryMs - Date.now();
    let exactTimeoutId: number | undefined;
    if (msUntilExpiry > 0 && msUntilExpiry <= 86_400_000) {
      exactTimeoutId = window.setTimeout(() => {
        setSubscriptionClockMs(Date.now());
      }, msUntilExpiry + 500);
    }
    return () => {
      window.clearInterval(intervalId);
      if (exactTimeoutId !== undefined) {
        window.clearTimeout(exactTimeoutId);
      }
    };
  }, [effectiveTenant, tenantExpiryMs]);

  const isTenantOwner = Boolean(
    effectiveTenant &&
      firebaseUser &&
      (effectiveTenant.ownerId === firebaseUser.uid || (isSuperAdmin && Boolean(supportSession)))
  );
  const canApproveOwnershipTransfers = Boolean(isSuperAdmin && firebaseUser?.emailVerified);
  // Strict separation: ONLY Shop Owner & Super Admin can view buying prices, stock valuation at cost, and profit
  const canViewAdminFinancials = isSuperAdmin || isTenantOwner;

  // System Admin retains full cross-shop management access regardless of individual shop subscription state.
  const isSubscriptionExpired = Boolean(
    !isSuperAdmin &&
      effectiveTenant &&
      (effectiveTenant.subscriptionStatus === 'expired' ||
        effectiveTenant.subscriptionStatus === 'suspended' ||
        isTimestampExpired(effectiveTenant.subscriptionExpiresAt) ||
        (tenantExpiryMs > 0 && tenantExpiryMs <= subscriptionClockMs))
  );

  const ownedShops = authorizedShops.filter((s) => s.accessRole === 'shop_owner');

  const permissions: StaffPermissions = isSuperAdmin || isTenantOwner
    ? OWNER_FULL_PERMISSIONS
    : employeeRecord && employeeRecord.isActive
      ? {
          canViewDashboard: employeeRecord.canViewDashboard ?? true,
          canManageSales: employeeRecord.canManageSales,
          canEditSales: employeeRecord.canEditSales ?? false,
          canManageOrders: employeeRecord.canManageOrders ?? employeeRecord.canManageSales,
          canManageMarketplace: employeeRecord.canManageMarketplace ?? false,
          canManageInventory: employeeRecord.canManageInventory,
          canTransferStock: employeeRecord.canTransferStock ?? false,
          canViewBuyingCosts: employeeRecord.canViewBuyingCosts ?? false,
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
        ownedShops,
        workspaceScope,
        setWorkspaceScope,
        enterAllShopsMode,
        refreshAuthorizedShops,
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
        contextResolvedForUid,
        contextError,
        staffAccessState,
        retryLoadAccount,
        supportSession,
        enterSupportAccess,
        exitSupportAccess,
        recordSupportAction,
        refreshAccount,
        signInGoogle,
        signInEmail,
        signInWithEmailOrPhone,
        registerEmail,
        changePassword,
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
