/**
 * Shared identity validation helper for System Admin verification on the frontend.
 * Admin privileges are strictly database-backed (/admins/{uid} or /users/{uid}.role === 'super_admin')
 * with zero hardcoded user emails or UIDs.
 */
const VALID_FIREBASE_UID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export interface FirebaseIdentityLike {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
  isSuperAdmin?: boolean | null;
  role?: string | null;
}

/**
 * Strictly verifies that the authenticated Firebase user has a valid UID,
 * a verified email address, and verified database-backed System Admin status.
 */
export function isAuthorizedSystemAdminIdentity(user: FirebaseIdentityLike | null | undefined): boolean {
  if (!user) return false;
  const uid = (user.uid || '').trim();
  const hasAdminRole = user.isSuperAdmin === true || user.role === 'super_admin';
  return VALID_FIREBASE_UID_REGEX.test(uid) && user.emailVerified === true && hasAdminRole;
}

