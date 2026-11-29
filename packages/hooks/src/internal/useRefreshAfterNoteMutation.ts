'use client';

import { useCallback, useContext } from 'react';
import { YouVersionPlatformConfiguration } from '@youversion/platform-core';
import { QueryClientContext } from './QueryClientContext';
import { useQueryKeyBase } from './useQueryKeyBase';
import { useUserScope } from './useUserScope';

/** Capture the provider and account whose active reads a successful write should refresh. */
export function useRefreshAfterNoteMutation(): (accessToken: string) => (() => void) | undefined {
  const queryClient = useContext(QueryClientContext);
  const keyBase = useQueryKeyBase();
  const account = useUserScope();

  return useCallback(
    (accessToken: string) => {
      if (
        !queryClient ||
        account === null ||
        YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'write_notes') !== accessToken
      ) {
        return undefined;
      }

      return () => {
        // Writes can move or remove attachments. Refresh each displayed scope for
        // this account and mark any previously visited scopes stale.
        for (const resource of ['chapterNotes', 'highlights']) {
          const filters = { queryKey: [...keyBase, resource, account] };
          void queryClient
            .cancelQueries({
              ...filters,
              type: 'active',
              predicate: (query) =>
                query.state.fetchStatus === 'fetching' && query.state.data === undefined,
            })
            .then(() => queryClient.invalidateQueries(filters));
        }
      };
    },
    [account, keyBase, queryClient],
  );
}
