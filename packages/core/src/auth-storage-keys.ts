import { removeStorageItem } from './web-storage';

export const AUTH_STATE_KEY = 'youversion-auth-state';
export const AUTH_CODE_VERIFIER_KEY = 'youversion-auth-code-verifier';
export const AUTH_ACCESS_TOKEN_KEY = 'accessToken';
export const AUTH_REFRESH_TOKEN_KEY = 'refreshToken';
export const AUTH_EXPIRY_KEY = 'expiryDate';
export const AUTH_USER_INFO_KEY = 'userInfo';
export const AUTH_SCOPE_KEY = 'youversion-auth-scope';
export const AUTH_REDIRECT_URI_KEY = 'youversion-auth-redirect-uri';
/** Granted data-exchange permissions seen before the code exchange. */
export const AUTH_PENDING_PERMISSIONS_KEY = 'youversion-auth-pending-granted-permissions';
/** Requested data-exchange permissions, bound to the OAuth state. */
export const AUTH_REQUESTED_PERMISSIONS_KEY = 'youversion-auth-requested-permissions';

/**
 * Discards everything the OAuth handoff stashed for the redirect round-trip.
 * Cleanup only — it never throws, so it is safe on both the success and the
 * failure path of the code exchange.
 */
export function clearOAuthHandoff(storage: Storage | null): void {
  removeStorageItem(storage, AUTH_CODE_VERIFIER_KEY);
  removeStorageItem(storage, AUTH_REDIRECT_URI_KEY);
  removeStorageItem(storage, AUTH_STATE_KEY);
  removeStorageItem(storage, AUTH_PENDING_PERMISSIONS_KEY);
  removeStorageItem(storage, AUTH_REQUESTED_PERMISSIONS_KEY);
}
