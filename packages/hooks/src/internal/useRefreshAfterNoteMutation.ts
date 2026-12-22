'use client';

import { useCallback, useContext } from 'react';
import { YouVersionPlatformConfiguration } from '@youversion/platform-core';
import { QueryClientContext } from './QueryClientContext';
import { useUserScope } from './useUserScope';
import { useQueryKeyBase } from './useQueryKeyBase';
import { refreshQueries } from './refreshQueries';
import { chapterNotesKey } from './chapterNotesCache';

/** Capture the provider and account whose reads a successful write should refresh. */
export function useRefreshAfterNoteMutation(): (accessToken: string) => (() => void) | undefined {
  const queryClient = useContext(QueryClientContext);
  const account = useUserScope();
  const keyBase = useQueryKeyBase();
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
        for (const queryKey of [
          chapterNotesKey(keyBase, account),
          [...keyBase, 'highlights', account],
        ]) {
          void refreshQueries(queryClient, { queryKey }, true);
        }
      };
    },
    [account, keyBase, queryClient],
  );
}
