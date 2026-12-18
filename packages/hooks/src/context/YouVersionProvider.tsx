'use client';

import type { LazyExoticComponent, PropsWithChildren, ReactNode } from 'react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { YouVersionContext } from './YouVersionContext';
import type YouVersionAuthProvider from './YouVersionAuthProvider';
import { serializeAdditionalHeaders } from '../internal/additionalHeadersKey';
import { InternalQueryClientProvider } from '../internal/QueryClientContext';
import { queryClientDefaultOptions } from '../internal/queryClientDefaults';
import {
  YouVersionPlatformConfiguration,
  type YouVersionUserInfoJSON,
} from '@youversion/platform-core';

interface YouVersionProviderPropsBase {
  children: ReactNode;
  appKey: string;
  apiHost?: string;
  /**
   * Optional request timeout, in milliseconds, for API calls made through
   * hooks created by this provider. Omit to keep the core client's default.
   */
  timeout?: number;
  theme?: 'light' | 'dark' | 'system';
  /**
   * Integrator display name for the sign-in dialog body copy. Synced onto
   * `YouVersionPlatformConfiguration.appName`. The UI package also mirrors this
   * onto its bundled core copy (tsup `noExternal`), so pass it via
   * `YouVersionProvider` props — do not set the config from a separate
   * `@youversion/platform-core` import when consuming `@youversion/platform-react-ui`.
   */
  appName?: string;
  /**
   * Optional pitch line for the sign-in dialog. Synced onto
   * `YouVersionPlatformConfiguration.signInPromptMessage` (and mirrored by the
   * UI provider onto its bundled core copy — same dual-instance caveat as `appName`).
   */
  signInPromptMessage?: string;
  /**
   * Extra HTTP headers to add to every API call made through hooks created by
   * this provider. Values here override the SDK's built-in headers when keys
   * collide — useful for wrappers (e.g. the React Native Expo SDK) that need
   * to replace `X-YVP-Sdk` with their own identifier.
   */
  additionalHeaders?: Record<string, string>;
  /**
   * Bible version ids this app may use. Unset = no restriction. `[]` permits
   * nothing. Synced onto `YouVersionPlatformConfiguration` during render so
   * the first child fetch sees the filter (YPE-4657).
   */
  permittedVersionIds?: number[];
  /**
   * Bible version ids this app may not use. Unset or `[]` excludes nothing.
   * Exclusion wins over `permittedVersionIds`.
   */
  excludedVersionIds?: number[];
  /**
   * BCP 47 language tags this app may use (`en`, `zh-Hans`). Unset = no
   * restriction. `[]` permits nothing.
   */
  permittedLanguageTags?: string[];
}

interface YouVersionProviderPropsWithAuth extends YouVersionProviderPropsBase {
  authRedirectUrl: string;
  includeAuth: true;
  /**
   * Host-controlled auth state. When provided (including `null`), the host owns
   * sign-in and this profile drives the in-app auth UI instead of the web
   * token/OAuth flow. Used by the React Native Expo SDK to surface native sign-in.
   */
  userInfo?: YouVersionUserInfoJSON | null;
}

interface YouVersionProviderPropsWithoutAuth extends YouVersionProviderPropsBase {
  includeAuth?: false;
  authRedirectUrl?: never;
}

let authProvider: LazyExoticComponent<typeof YouVersionAuthProvider> | undefined;

function getAuthProvider(): LazyExoticComponent<typeof YouVersionAuthProvider> {
  authProvider ??= lazy(() => import('./YouVersionAuthProvider'));
  return authProvider;
}

function useResolvedTheme(theme: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => {
    if (theme !== 'system') return theme;
    if (!globalThis.window) return 'light';
    return globalThis.window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    if (theme !== 'system') {
      setResolved(theme);
      return;
    }

    if (!globalThis.window) return;

    const mediaQueryList = globalThis.window.matchMedia('(prefers-color-scheme: dark)');
    setResolved(mediaQueryList.matches ? 'dark' : 'light');

    const handler = (e: MediaQueryListEvent) => {
      setResolved(e.matches ? 'dark' : 'light');
    };
    mediaQueryList.addEventListener('change', handler);
    return () => mediaQueryList.removeEventListener('change', handler);
  }, [theme]);

  return resolved;
}

export function YouVersionProvider(
  props: PropsWithChildren<YouVersionProviderPropsWithAuth | YouVersionProviderPropsWithoutAuth>,
): React.ReactElement {
  // Fail loudly on a missing/empty app key. Without this the SDK renders an
  // empty shell and only surfaces errors in the console — see YPE-1565. The UI
  // package's provider catches this earlier and renders a styled message
  // instead; this throw is the baseline guarantee for hooks-only consumers.
  //
  // The guard lives in this thin wrapper so the hook-bearing implementation is
  // never entered with an invalid key. Keeping the throw out of the component
  // that calls hooks avoids any hook-order inconsistency if a mounted provider
  // ever transitions between a valid and an empty appKey.
  if (!props.appKey?.trim()) {
    throw new Error(
      'YouVersionProvider: a non-empty "appKey" is required. If you load it from an ' +
        'environment variable, make sure it is set and restart your dev server.',
    );
  }

  return <YouVersionProviderInner {...props} />;
}

function YouVersionProviderInner(
  props: PropsWithChildren<YouVersionProviderPropsWithAuth | YouVersionProviderPropsWithoutAuth>,
): React.ReactElement {
  const {
    appKey,
    apiHost = 'api.youversion.com',
    timeout,
    includeAuth,
    theme = 'light',
    additionalHeaders,
    appName,
    signInPromptMessage,
    permittedVersionIds,
    excludedVersionIds,
    permittedLanguageTags,
    children,
  } = props;

  YouVersionPlatformConfiguration.permittedVersionIds = permittedVersionIds;
  YouVersionPlatformConfiguration.excludedVersionIds = excludedVersionIds;
  YouVersionPlatformConfiguration.permittedLanguageTags = permittedLanguageTags;

  const resolvedTheme = useResolvedTheme(theme);

  // This QueryClient is private.
  // `useApiData` uses this client.
  // Callers cannot read query keys or the cache.
  //
  // The client travels on `QueryClientContext`, not on TanStack's
  // `QueryClientProvider`. That provider would shadow the host app's own
  // client for host components rendered inside this tree whenever the host's
  // `@tanstack/react-query` dedupes to the copy this package pins.
  //
  // The initializer in `useState` runs once per instance.
  // `useMemo` does not give that guarantee.
  // If a module holds the client, SSR requests share one cache.
  // Concurrent renderers also share that cache.
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: queryClientDefaultOptions }),
  );

  // Stable identity so memoized consumers (hooks that build ApiClient) don't
  // rebuild when the parent re-renders with an inline object literal. Sort
  // entries before serialising so key-insertion-order differences don't
  // invalidate the memo for headers that are semantically identical.
  const additionalHeadersKey = serializeAdditionalHeaders(additionalHeaders);
  const stableAdditionalHeaders = useMemo(
    () => additionalHeaders,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Equivalent headers must keep the same reference across renders.
    [additionalHeadersKey],
  );

  // Sync props to YouVersionPlatformConfiguration so any code that reads the
  // static config (e.g. core's auth/PKCE flows, called from user actions) sees
  // the same values. Children that read via context get the prop directly
  // below, so they don't depend on this effect having run yet.
  useEffect(() => {
    YouVersionPlatformConfiguration.appKey = appKey;
    YouVersionPlatformConfiguration.apiHost = apiHost;
    YouVersionPlatformConfiguration.appName = appName;
    YouVersionPlatformConfiguration.signInPromptMessage = signInPromptMessage;
  }, [appKey, apiHost, appName, signInPromptMessage]);

  const contextValue = {
    appKey,
    apiHost,
    timeout,
    installationId: YouVersionPlatformConfiguration.installationId,
    theme: resolvedTheme,
    authEnabled: !!includeAuth,
    additionalHeaders: stableAdditionalHeaders,
  };

  if (includeAuth) {
    const AuthProvider = getAuthProvider();
    return (
      <YouVersionContext.Provider value={contextValue}>
        <InternalQueryClientProvider client={queryClient}>
          <Suspense>
            <AuthProvider
              config={{ appKey, apiHost, redirectUri: props.authRedirectUrl }}
              userInfo={props.userInfo}
            >
              {children}
            </AuthProvider>
          </Suspense>
        </InternalQueryClientProvider>
      </YouVersionContext.Provider>
    );
  }

  return (
    <YouVersionContext.Provider value={contextValue}>
      <InternalQueryClientProvider client={queryClient}>{children}</InternalQueryClientProvider>
    </YouVersionContext.Provider>
  );
}
