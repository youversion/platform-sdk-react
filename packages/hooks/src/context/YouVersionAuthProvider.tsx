'use client';

import {
  YouVersionAPIUsers,
  OAuthCallbackSupersededError,
  VerifiedOAuthCallbackError,
  YouVersionPlatformConfiguration,
  YouVersionUserInfo,
  type YouVersionUserInfoJSON,
} from '@youversion/platform-core';
import React, { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { AuthConfig, AuthContextValue } from '../types/auth';
import { YouVersionAuthContext } from './YouVersionAuthContext';

interface YouVersionAuthProviderProps {
  config: AuthConfig;
  /**
   * Host-controlled auth state. When provided (including `null`), the host owns
   * sign-in (e.g. the React Native Expo SDK signs in natively and passes the
   * resulting profile down). In that mode the web token/OAuth init is skipped and
   * this value drives `userInfo`/`isAuthenticated`. Leave `undefined` for the
   * default web-managed flow.
   */
  userInfo?: YouVersionUserInfoJSON | null;
  children: ReactNode;
}

function getCredentialedUserInfo(currentUser: YouVersionUserInfo | null = null) {
  if (
    !YouVersionPlatformConfiguration.accessToken &&
    !YouVersionPlatformConfiguration.refreshToken
  ) {
    return null;
  }
  const storedUser = YouVersionAPIUsers.getStoredUserInfo();
  if (!YouVersionPlatformConfiguration.hasMismatchedOAuthSession) {
    return storedUser;
  }
  // A storage event can arrive midway through another tab's account replacement.
  return currentUser && currentUser.userId === storedUser?.userId ? storedUser : null;
}

export default function YouVersionAuthProvider({
  config,
  userInfo: controlledUserInfo,
  children,
}: YouVersionAuthProviderProps): React.ReactElement {
  const isHostControlled = controlledUserInfo !== undefined;
  const [userInfo, setUserInfo] = useState<YouVersionUserInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [oauthCallbackState, setOAuthCallbackState] = useState<string | null>(null);
  const [oauthFailedCallbackState, setOAuthFailedCallbackState] = useState<string | null>(null);
  const [oauthCallbackSuperseded, setOAuthCallbackSuperseded] = useState(false);
  const [accountRevision, setAccountRevision] = useState(0);

  const publishUserInfo = useCallback<AuthContextValue['setUserInfo']>((nextUser) => {
    if (nextUser === null) setAccountRevision((revision) => revision + 1);
    setUserInfo(nextUser);
  }, []);

  useEffect(() => {
    if (!isHostControlled) return;
    setUserInfo(controlledUserInfo ? new YouVersionUserInfo(controlledUserInfo) : null);
    setIsLoading(false);
  }, [isHostControlled, controlledUserInfo]);

  useEffect(() => {
    if (isHostControlled) return;
    setIsLoading(true);
    let mounted = true;
    let sessionChanged = false;
    const initAuth = async () => {
      // Set configuration
      YouVersionPlatformConfiguration.appKey = config.appKey;
      YouVersionPlatformConfiguration.apiHost = config.apiHost ?? 'api.youversion.com';

      if (globalThis.window) {
        const refreshToken = YouVersionPlatformConfiguration.refreshToken;
        // Check for OAuth callback
        const urlParams = new URLSearchParams(globalThis.window.location.search);
        const state = urlParams.get('state');
        const isOAuthCallback = urlParams.has('state') || urlParams.has('error');

        if (isOAuthCallback) {
          const pendingState = state && YouVersionAPIUsers.isSignInPending(state) ? state : null;
          try {
            const result = await YouVersionAPIUsers.handleAuthCallback();
            // A verified state-only callback has already navigated to obtain the code.
            if (!result && state && !urlParams.get('code') && !urlParams.get('error')) {
              return;
            }
            if (result) {
              if (!mounted) return;
              const storedUser = YouVersionAPIUsers.getStoredUserInfo();
              const refreshToken = result.refreshToken || null;
              const callbackMatchesSession =
                storedUser?.userId === result.yvpUserId &&
                result.accessToken === YouVersionPlatformConfiguration.accessToken &&
                refreshToken === YouVersionPlatformConfiguration.refreshToken;
              if (!sessionChanged || callbackMatchesSession) setUserInfo(storedUser);
              if (callbackMatchesSession && result.accessToken) {
                setOAuthCallbackState(state);
              } else if (sessionChanged) setOAuthCallbackSuperseded(true);
            }
          } catch (err) {
            if (!mounted) return;
            const error = err instanceof Error ? err : new Error('Auth callback failed');
            if (process.env.NODE_ENV === 'development') {
              console.error('Auth callback failed:', error);
            }
            if (error instanceof OAuthCallbackSupersededError) {
              setOAuthCallbackSuperseded(true);
            } else {
              const failedState =
                error instanceof VerifiedOAuthCallbackError ? state : pendingState;
              setOAuthFailedCallbackState(failedState);
            }
            if (!sessionChanged) {
              setError(error);
              setUserInfo(getCredentialedUserInfo());
            }
          }
        } else {
          if (refreshToken) {
            try {
              // refreshTokenIfNeeded clears tokens (and the stored profile)
              // when the session has expired and cannot be refreshed.
              const refreshed = await YouVersionAPIUsers.refreshTokenIfNeeded();
              if (!mounted) return;
              if (!sessionChanged) {
                const storedUser = refreshed ? YouVersionAPIUsers.getStoredUserInfo() : null;
                setUserInfo(storedUser);
              }
            } catch {
              if (!mounted) return;
              if (!sessionChanged) setUserInfo(null);
            }
          } else {
            setUserInfo(null);
          }
        }
      }

      if (!mounted) return;
      setIsLoading(false);
    };

    function syncSession(event: StorageEvent) {
      if (
        !YouVersionPlatformConfiguration.isAuthSessionEvent(event, { includeScopeChanges: false })
      ) {
        return;
      }
      sessionChanged = true;
      const accountChanged = YouVersionPlatformConfiguration.didStoredAccountChange(event);
      if (accountChanged) {
        setAccountRevision((revision) => revision + 1);
      }
      setOAuthCallbackState(null);
      setOAuthFailedCallbackState(null);
      setUserInfo(getCredentialedUserInfo);
    }

    globalThis.window?.addEventListener?.('storage', syncSession);
    void initAuth();
    return () => {
      mounted = false;
      globalThis.window?.removeEventListener?.('storage', syncSession);
    };
  }, [isHostControlled]); // eslint-disable-line react-hooks/exhaustive-deps -- Replaying initialization on config changes could process the OAuth callback twice.

  const value: AuthContextValue = {
    userInfo,
    setUserInfo: publishUserInfo,
    isLoading,
    error,
    redirectUri: config.redirectUri,
    accountRevision,
    oauthCallbackState,
    oauthFailedCallbackState,
    oauthCallbackSuperseded,
    isHostControlled,
  };

  return <YouVersionAuthContext.Provider value={value}>{children}</YouVersionAuthContext.Provider>;
}
