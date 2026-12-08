'use client';

import { useCallback, useContext } from 'react';
import { YouVersionPlatformConfiguration } from '@youversion/platform-core';
import { QueryClientContext } from './QueryClientContext';
import { useUserScope } from './useUserScope';
import { refreshQueries } from './refreshQueries';

/** Capture the provider and account whose reads a successful write should refresh. */
export function useRefreshAfterNoteMutation(): (accessToken: string) => (() => void) | undefined {
  const queryClient = useContext(QueryClientContext);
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
        // This client belongs to one provider. Refresh the account's reads in every
        // locale and Bible version; each GET supplies its own authoritative result.
        void refreshQueries(
          queryClient,
          {
            predicate: ({ queryKey }) =>
              (queryKey[5] === 'chapterNotes' || queryKey[5] === 'highlights') &&
              queryKey[6] === account,
          },
          true,
        );
      };
    },
    [account, queryClient],
  );
}
