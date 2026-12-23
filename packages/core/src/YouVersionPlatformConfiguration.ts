import {
  StoredGrantsSchema,
  type StoredGrants,
  StoredOAuthSessionSchema,
  type StoredOAuthSession,
} from './schemas/auth';
import { YouVersionUserInfoJSONSchema, type YouVersionUserInfoJSON } from './schemas/user-info';
import { parsePermissionList } from './permissions';
import type { AuthenticationScopes } from './types';
import { versionFilterState } from './version-filter-state';
import { getInstallationId, setInstallationId } from './installation-id';
import { getLocalStorage, removeStorageItem, setStorageItem } from './web-storage';
import {
  clearOAuthHandoff,
  AUTH_STATE_KEY,
  AUTH_ACCESS_TOKEN_KEY,
  AUTH_REFRESH_TOKEN_KEY,
  AUTH_EXPIRY_KEY,
  AUTH_USER_INFO_KEY,
  AUTH_SCOPE_KEY,
} from './auth-storage-keys';

const AUTH_SESSION_CHANGED_EVENT = 'youversion:auth-session-changed';

/** Historical Notes access loss; a null account means storage was cleared for all accounts. */
export type AuthSessionChange = {
  notesAccessLostFor?: string | null;
  /** Grant that lost Notes access, when known from the previous session. */
  notesAccessLostGrantId?: string;
  /** The Notes grant downgrade could not be persisted; do not immediately retry the denied read. */
  notesRevocationFailed?: boolean;
};

function lostNotesAccess(
  previous: StoredOAuthSession | null | undefined,
  next: StoredOAuthSession | null | undefined,
): AuthSessionChange {
  return previous &&
    parsePermissionList(previous.scope).includes('read_notes') &&
    (!next ||
      previous.userId !== next.userId ||
      !parsePermissionList(next.scope).includes('read_notes'))
    ? { notesAccessLostFor: previous.userId, notesAccessLostGrantId: previous.authorizationId }
    : {};
}

function parseOAuthSession(raw: string | null): StoredOAuthSession | undefined {
  try {
    return StoredOAuthSessionSchema.parse(JSON.parse(raw ?? 'null'));
  } catch {
    return undefined;
  }
}

function notifyAuthSessionChanged(change: AuthSessionChange = {}): void {
  const browser = globalThis.window;
  if (browser?.CustomEvent) {
    browser.dispatchEvent?.(
      new browser.CustomEvent(AUTH_SESSION_CHANGED_EVENT, { detail: change }),
    );
  }
}

function parseStoredUserInfo(raw: string | null | undefined): YouVersionUserInfoJSON | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = YouVersionUserInfoJSONSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function invalidateAuthorization(storage: Storage | null, state: string | null | undefined) {
  if (state && storage?.getItem(AUTH_STATE_KEY) === state) {
    removeStorageItem(storage, AUTH_STATE_KEY);
  }
}

/**
 * Security Note: Tokens and the decoded user profile are stored in localStorage
 * for persistence. The ID token itself is never persisted — it is decoded once at
 * sign-in to derive the user profile and then discarded.
 * Ensure your application follows XSS prevention best practices:
 * - Sanitize user input
 * - Use Content Security Policy headers
 * - Avoid innerHTML with untrusted content
 */
export class YouVersionPlatformConfiguration {
  private static _appKey: string | null = null;
  private static _apiHost: string = 'api.youversion.com';
  private static _refreshTokenKey: string | null = null;
  private static _expiryDateKey: string | null = null;
  private static _signInPromptMessage: string | undefined = undefined;
  private static _appName: string | undefined = undefined;

  /**
   * Persists the session tokens; a `null` value clears the corresponding key.
   *
   * @returns `true` when every value it was asked to persist actually landed.
   *   The session lives entirely in storage — the {@link accessToken},
   *   {@link refreshToken}, and {@link tokenExpiryDate} getters read straight
   *   back out of it — so a caller reporting a successful sign-in must not do
   *   so on `false`. Clearing always reports `true`: removal is best-effort,
   *   and every reader tolerates a value that outlived its removal.
   */
  public static saveAuthData(
    accessToken: string | null,
    refreshToken: string | null,
    expiryDate: Date | null,
    oauthSession?: Pick<StoredOAuthSession, 'scope' | 'userId'> &
      Partial<Pick<StoredOAuthSession, 'authorizationId'>>,
  ): boolean {
    const storage = getLocalStorage();
    const previousSession = this.readOAuthSession();
    const previousState =
      accessToken !== null && oauthSession && oauthSession.userId !== this.currentUserId
        ? storage?.getItem(AUTH_STATE_KEY)
        : null;
    let persisted = true;

    if (accessToken !== null) {
      if (oauthSession) {
        const value = JSON.stringify({
          ...oauthSession,
          // Rotation explicitly carries the field, including an absent legacy ID.
          authorizationId: Object.hasOwn(oauthSession, 'authorizationId')
            ? oauthSession.authorizationId
            : globalThis.crypto?.randomUUID?.(),
          accessToken,
          refreshToken,
          expiresAt: expiryDate?.getTime() ?? null,
        });
        persisted = setStorageItem(storage, AUTH_SCOPE_KEY, value) && persisted;
      } else {
        removeStorageItem(storage, AUTH_SCOPE_KEY);
      }
      persisted = setStorageItem(storage, AUTH_ACCESS_TOKEN_KEY, accessToken) && persisted;
    } else {
      removeStorageItem(storage, AUTH_ACCESS_TOKEN_KEY);
      removeStorageItem(storage, AUTH_SCOPE_KEY);
    }

    if (refreshToken !== null) {
      persisted = setStorageItem(storage, AUTH_REFRESH_TOKEN_KEY, refreshToken) && persisted;
    } else {
      removeStorageItem(storage, AUTH_REFRESH_TOKEN_KEY);
    }

    if (expiryDate !== null) {
      persisted = setStorageItem(storage, AUTH_EXPIRY_KEY, expiryDate.toISOString()) && persisted;
    } else {
      removeStorageItem(storage, AUTH_EXPIRY_KEY);
    }

    if (persisted) invalidateAuthorization(storage, previousState);
    notifyAuthSessionChanged(lostNotesAccess(previousSession, this.readOAuthSession()));
    return persisted;
  }

  /**
   * Persists the decoded user profile derived from the ID token at sign-in.
   * Pass `null` to remove any stored profile.
   *
   * @returns `true` when the profile was actually persisted (or removed) — see
   *   {@link saveAuthData} for why a caller must not ignore a `false`.
   */
  public static saveUserInfo(userInfo: YouVersionUserInfoJSON | null): boolean {
    const storage = getLocalStorage();
    const previousId = parseStoredUserInfo(storage?.getItem(AUTH_USER_INFO_KEY))?.id ?? null;
    const previousState =
      previousId !== (userInfo?.id ?? null) ? storage?.getItem(AUTH_STATE_KEY) : null;

    if (userInfo === null) {
      removeStorageItem(storage, AUTH_USER_INFO_KEY);
      if (!storage?.getItem(AUTH_USER_INFO_KEY)) invalidateAuthorization(storage, previousState);
      notifyAuthSessionChanged();
      return true;
    }

    const persisted = setStorageItem(storage, AUTH_USER_INFO_KEY, JSON.stringify(userInfo));
    if (persisted) invalidateAuthorization(storage, previousState);
    notifyAuthSessionChanged();
    return persisted;
  }

  public static clearAuthTokens(): void {
    this.saveAuthData(null, null, null);
    this.saveUserInfo(null);
    this.clearGrantedPermissions();
    this.clearDataExchangeInitiator();
    clearOAuthHandoff(getLocalStorage());
  }

  /**
   * Opaque identity of the current OAuth grant. A new authorization changes it
   * even when the token is reused. Token rotation preserves it. Returns null
   * for missing, mismatched or legacy sessions without a grant ID.
   */
  public static get oauthGrantId(): string | null {
    return this.readOAuthSession()?.authorizationId ?? null;
  }

  /** Returns an account's token; scoped requests require a verified OAuth grant. */
  public static getOAuthAccessToken(
    userId: string | null,
    scope?: AuthenticationScopes,
  ): string | null {
    const session = this.readOAuthSession();
    if (session) {
      return session.userId === userId &&
        (scope === undefined || parsePermissionList(session.scope).includes(scope))
        ? session.accessToken
        : null;
    }
    return session === undefined &&
      scope === undefined &&
      userId !== null &&
      this.currentUserId === userId
      ? this.accessToken
      : null;
  }

  /**
   * Whether a persisted OAuth binding is invalid or disagrees with the stored credentials or profile.
   * An absent legacy binding does not block profile display. Managed account requests still need
   * a validated token from `getOAuthAccessToken`.
   */
  public static get hasMismatchedOAuthSession(): boolean {
    return this.readOAuthSession() === null;
  }

  /** Whether this event can change the browser auth session. */
  public static isAuthSessionEvent(
    event: Pick<StorageEvent, 'key' | 'storageArea'> &
      Partial<Pick<StorageEvent, 'oldValue' | 'newValue'>>,
    options: { includeScopeChanges?: boolean } = {},
  ): boolean {
    if (event.key === AUTH_SCOPE_KEY && options.includeScopeChanges === false) {
      const previous = parseOAuthSession(event.oldValue ?? null);
      const next = parseOAuthSession(event.newValue ?? null);
      // Parsed bindings have canonical field order. A scope-only change does not replace
      // the completed OAuth callback needed to resume a lazily mounted Reader's draft.
      if (
        previous &&
        next &&
        JSON.stringify({ ...previous, scope: undefined }) ===
          JSON.stringify({ ...next, scope: undefined })
      )
        return false;
    }
    return (
      event.storageArea === getLocalStorage() &&
      (event.key === null ||
        new Set<string>([
          AUTH_ACCESS_TOKEN_KEY,
          AUTH_REFRESH_TOKEN_KEY,
          AUTH_USER_INFO_KEY,
          AUTH_SCOPE_KEY,
        ]).has(event.key))
    );
  }

  /**
   * Subscribes to SDK credential, profile or permission writes in this document and auth
   * storage changes from other documents. Re-read the current session in the
   * callback, which receives only the affected account on a historical Notes grant loss.
   * Current eligibility must still be read from storage; queued events can describe an earlier loss.
   * Returns an unsubscribe function.
   */
  public static subscribeToAuthSessionChanges(
    this: void,
    listener: (change?: AuthSessionChange) => void,
  ): () => void {
    const browser = globalThis.window;
    const onStorage = (event: StorageEvent) => {
      // Permission changes refresh subscribers without resetting OAuth callback state.
      if (
        event.key === YouVersionPlatformConfiguration.grantedPermissionsKey &&
        event.storageArea === getLocalStorage()
      ) {
        listener();
        return;
      }
      if (YouVersionPlatformConfiguration.isAuthSessionEvent(event)) {
        if (event.key === null) {
          listener({ notesAccessLostFor: null });
          return;
        }
        listener(
          event.key === AUTH_SCOPE_KEY
            ? lostNotesAccess(parseOAuthSession(event.oldValue), parseOAuthSession(event.newValue))
            : undefined,
        );
      }
    };
    const onSession = (event: Event) => {
      // SAFETY: only the SDK publishes this event, with the sanitized payload above.
      listener((event as CustomEvent<AuthSessionChange>).detail);
    };
    browser?.addEventListener?.(AUTH_SESSION_CHANGED_EVENT, onSession);
    browser?.addEventListener?.('storage', onStorage);
    return () => {
      browser?.removeEventListener?.(AUTH_SESSION_CHANGED_EVENT, onSession);
      browser?.removeEventListener?.('storage', onStorage);
    };
  }

  /** @internal Remove only a still-current session's Notes grant, without rewriting tokens. */
  public static revokeNotesReadAccess(expected: StoredOAuthSession): void {
    const current = this.readOAuthSession();
    if (!current || JSON.stringify(current) !== JSON.stringify(expected)) return;
    const scope = parsePermissionList(current.scope)
      .filter((permission) => permission !== 'read_notes')
      .join(' ');
    const persisted = setStorageItem(
      getLocalStorage(),
      AUTH_SCOPE_KEY,
      JSON.stringify({ ...current, scope }),
    );
    notifyAuthSessionChanged({
      notesAccessLostFor: current.userId,
      notesAccessLostGrantId: current.authorizationId,
      notesRevocationFailed: !persisted,
    });
  }

  /** @internal A legacy rotation completed after this account's scoped binding was written. */
  public static get hasExpiredLegacyRotation(): boolean {
    const storage = getLocalStorage();
    const raw = storage?.getItem(AUTH_SCOPE_KEY);
    if (!raw) return false;
    try {
      const session = StoredOAuthSessionSchema.parse(JSON.parse(raw));
      const expiresAt = this.tokenExpiryDate?.getTime();
      return (
        session.userId === this.currentUserId &&
        session.expiresAt !== undefined &&
        session.expiresAt !== null &&
        expiresAt !== undefined &&
        expiresAt <= Date.now() &&
        expiresAt > session.expiresAt &&
        (session.accessToken !== this.accessToken || session.refreshToken !== this.refreshToken) &&
        storage?.getItem(AUTH_SCOPE_KEY) === raw
      );
    } catch {
      return false;
    }
  }

  /** @internal Reads the OAuth session for token rotation, or `null` for a mismatched record. */
  public static readOAuthSession(): StoredOAuthSession | null | undefined {
    const storage = getLocalStorage();
    const raw = storage?.getItem(AUTH_SCOPE_KEY);
    if (raw === null || raw === undefined) return undefined;
    try {
      const session = StoredOAuthSessionSchema.parse(JSON.parse(raw));
      // A different tab may be partway through replacing the token or profile.
      return session.accessToken === storage?.getItem(AUTH_ACCESS_TOKEN_KEY) &&
        session.refreshToken === (storage?.getItem(AUTH_REFRESH_TOKEN_KEY) ?? null) &&
        session.userId === this.currentUserId
        ? session
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Optimistic cache of the data-exchange permissions the server told us are
   * granted (seeded from `granted_permissions` on the sign-in / data-exchange
   * callbacks). It is optimistic only: the server is the source of truth, and callers
   * can invalidate a denied permission via
   * {@link removeGrantedPermission}.
   *
   * The cache is only read back when `userId` matches the
   * current {@link storedUserInfo}. This prevents one user's grants from leaking
   * to a later user who signs in without a {@link clearAuthTokens} in between.
   */
  private static readonly grantedPermissionsKey = 'youversion-platform:granted-permissions';

  /** The id of the user the cache is scoped to, or `null` when signed out. */
  private static get currentUserId(): string | null {
    return this.storedUserInfo?.id ?? null;
  }

  /**
   * Reads the stored grants for the given user, or `null` when absent,
   * malformed, or in the legacy bare-array format (which is treated as absent).
   */
  private static readStoredGrants(userId: string | null): StoredGrants | null {
    if (!userId) return null;
    const raw = getLocalStorage()?.getItem(this.grantedPermissionsKey);
    if (!raw) return null;
    try {
      const parsed = StoredGrantsSchema.safeParse(JSON.parse(raw));
      return parsed.success && parsed.data.userId === userId ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private static writeStoredGrants(grants: StoredGrants): void {
    const storage = getLocalStorage();
    const next = JSON.stringify(grants);
    if (storage?.getItem(this.grantedPermissionsKey) === next) return;
    if (setStorageItem(storage, this.grantedPermissionsKey, next)) notifyAuthSessionChanged();
  }

  public static get grantedPermissions(): string[] {
    return this.readStoredGrants(this.currentUserId)?.permissions ?? [];
  }

  /** Identifies the current Highlights permission across tabs, or null for absent or legacy grants. */
  public static get highlightGrantId(): string | null {
    return this.readStoredGrants(this.currentUserId)?.highlightGrantId ?? null;
  }

  /**
   * Merges `permissions` into the cache (union) when the cached entry belongs to
   * the current user; a different (or absent) owner is replaced wholesale.
   * No-ops when signed out, since grants must be scoped to a user.
   */
  public static saveGrantedPermissions(permissions: string[]): void {
    const userId = this.currentUserId;
    if (!userId) return;
    const stored = this.readStoredGrants(userId);
    const merged = new Set([...(stored?.permissions ?? []), ...permissions]);
    // Hosted consent can restore Highlights without replacing the OAuth session.
    const restored = merged.has('highlights') && !stored?.permissions.includes('highlights');
    this.writeStoredGrants({
      userId,
      permissions: [...merged],
      highlightGrantId: restored
        ? (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2))
        : stored?.highlightGrantId,
    });
  }

  /** Drops one cached permission for the current user after a confirmed denial. */
  public static removeGrantedPermission(permission: string): void {
    const userId = this.currentUserId;
    if (!userId) return;
    const stored = this.readStoredGrants(userId);
    if (!stored?.permissions.includes(permission)) return;
    this.writeStoredGrants({
      userId,
      permissions: stored.permissions.filter((entry) => entry !== permission),
      highlightGrantId: permission === 'highlights' ? undefined : stored.highlightGrantId,
    });
  }

  public static clearGrantedPermissions(): void {
    const storage = getLocalStorage();
    if (!storage?.getItem(this.grantedPermissionsKey)) return;
    removeStorageItem(storage, this.grantedPermissionsKey);
    if (storage.getItem(this.grantedPermissionsKey) === null) notifyAuthSessionChanged();
  }

  /**
   * The id of the user who initiated the pending data-exchange redirect.
   *
   * The just-in-time data-exchange flow is fire-and-forget: it full-page
   * redirects to a hosted consent page and the grant comes back on the return
   * URL. If a different user signs in on another tab before the redirect
   * returns, the grant would otherwise be saved under whoever is signed in when
   * the callback loads. Recording the initiating user here lets the callback
   * verify the same user is still signed in before honoring the grant.
   */
  private static readonly dataExchangeInitiatorKey = 'youversion-platform:data-exchange-initiator';

  /**
   * Records the current user as the initiator of a data-exchange redirect.
   * No-ops when signed out — the just-in-time flow only starts authenticated
   * (minting the token requires an access token), so a missing initiator on
   * return is treated as untrusted by {@link dataExchangeInitiator}'s consumer.
   */
  public static saveDataExchangeInitiator(): void {
    const userId = this.currentUserId;
    if (!userId) return;
    setStorageItem(getLocalStorage(), this.dataExchangeInitiatorKey, userId);
  }

  /** The initiating user's id for the pending data exchange, or `null`. */
  public static get dataExchangeInitiator(): string | null {
    return getLocalStorage()?.getItem(this.dataExchangeInitiatorKey) ?? null;
  }

  public static clearDataExchangeInitiator(): void {
    removeStorageItem(getLocalStorage(), this.dataExchangeInitiatorKey);
  }

  /** Optimistic check against the permission cache. Server 401/403 still wins. */
  public static hasPermission(permission: string): boolean {
    return this.grantedPermissions.includes(permission);
  }

  public static get accessToken(): string | null {
    return getLocalStorage()?.getItem(AUTH_ACCESS_TOKEN_KEY) ?? null;
  }

  public static get refreshToken(): string | null {
    return getLocalStorage()?.getItem(AUTH_REFRESH_TOKEN_KEY) ?? null;
  }

  /**
   * Returns the persisted user profile, validated against the expected schema.
   * Returns `null` when nothing is stored or the stored value is malformed.
   */
  public static get storedUserInfo(): YouVersionUserInfoJSON | null {
    return parseStoredUserInfo(getLocalStorage()?.getItem(AUTH_USER_INFO_KEY));
  }

  /** Whether a storage event records the loss or replacement of a signed-in profile. */
  public static didStoredAccountChange(
    event: Pick<StorageEvent, 'key' | 'oldValue' | 'newValue'>,
  ): boolean {
    if (event.key === null) return true;
    if (event.key !== AUTH_USER_INFO_KEY) return false;
    const previousUserId = parseStoredUserInfo(event.oldValue)?.id;
    return !!previousUserId && previousUserId !== parseStoredUserInfo(event.newValue)?.id;
  }

  public static get tokenExpiryDate(): Date | null {
    const dateString = getLocalStorage()?.getItem(AUTH_EXPIRY_KEY);
    return dateString ? new Date(dateString) : null;
  }

  static get appKey(): string | null {
    return this._appKey;
  }

  static set appKey(value: string | null) {
    this._appKey = value;
  }

  static get installationId(): string {
    return getInstallationId();
  }

  static set installationId(value: string | null) {
    setInstallationId(value);
  }

  static get apiHost(): string {
    return this._apiHost;
  }

  static set apiHost(value: string) {
    this._apiHost = value;
  }

  static get refreshTokenKey(): string | null {
    return this._refreshTokenKey;
  }

  static set refreshTokenKey(value: string) {
    this._refreshTokenKey = value;
  }

  static get expiryDateKey(): string | null {
    return this._expiryDateKey;
  }

  static set expiryDateKey(value: string) {
    this._expiryDateKey = value;
  }

  /**
   * The integrator's own pitch line shown in the sign-in dialog. Optional; not
   * persisted (it is supplied by configuration on each app load).
   */
  static get signInPromptMessage(): string | undefined {
    return this._signInPromptMessage;
  }

  static set signInPromptMessage(value: string | undefined) {
    this._signInPromptMessage = value;
  }

  /**
   * The integrator's display name used in the sign-in dialog copy (e.g.
   * "{appName} wants to connect to your YouVersion Bible App account"). Optional;
   * not persisted (it is supplied by configuration on each app load).
   */
  static get appName(): string | undefined {
    return this._appName;
  }

  static set appName(value: string | undefined) {
    this._appName = value;
  }

  /**
   * Allowlist of Bible version ids this app may use. Unset = no restriction.
   * An empty array permits nothing. See YPE-4657.
   */
  static get permittedVersionIds(): number[] | undefined {
    return versionFilterState.permittedVersionIds;
  }

  static set permittedVersionIds(value: number[] | undefined) {
    versionFilterState.permittedVersionIds = value;
  }

  /**
   * Denylist of Bible version ids this app may not use. Unset or empty =
   * exclude nothing. Exclusion wins over `permittedVersionIds`.
   */
  static get excludedVersionIds(): number[] | undefined {
    return versionFilterState.excludedVersionIds;
  }

  static set excludedVersionIds(value: number[] | undefined) {
    versionFilterState.excludedVersionIds = value;
  }

  /**
   * Allowlist of BCP 47 language tags (`en`, `zh-Hans`). Unset = no
   * restriction. An empty array permits nothing.
   */
  static get permittedLanguageTags(): string[] | undefined {
    return versionFilterState.permittedLanguageTags;
  }

  static set permittedLanguageTags(value: string[] | undefined) {
    versionFilterState.permittedLanguageTags = value;
  }
}
