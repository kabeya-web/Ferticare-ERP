/**
 * Single source of truth for authorized System Admin ownership-transfer identity checks on the frontend.
 * Synchronized with `isBootstrappedAdmin()` in `firestore.rules` and `isAuthorizedOwnershipAdminCaller()` in `server.ts`.
 */
export const AUTHORIZED_SYSTEM_ADMIN_EMAIL = 'mzakiruramadhan95@gmail.com';

const VALID_FIREBASE_UID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export interface FirebaseIdentityLike {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
}

/**
 * Strictly verifies that the authenticated Firebase user has a valid UID,
 * a verified email address, and matches the explicitly authorized System Admin email.
 */
export function isAuthorizedSystemAdminIdentity(user: FirebaseIdentityLike | null | undefined): boolean {
  if (!user) return false;
  const uid = (user.uid || '').trim();
  const email = (user.email || '').trim().toLowerCase();
  return (
    VALID_FIREBASE_UID_REGEX.test(uid) &&
    user.emailVerified === true &&
    email === AUTHORIZED_SYSTEM_ADMIN_EMAIL
  );
}
