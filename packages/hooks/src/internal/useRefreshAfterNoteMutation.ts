'use client';

import { useCallback, useContext } from 'react';
import { YouVersionPlatformConfiguration, type Note } from '@youversion/platform-core';
import { QueryClientContext } from './QueryClientContext';
import { useQueryKeyBase } from './useQueryKeyBase';
import { useUserScope } from './useUserScope';
import { refreshQueries } from './refreshQueries';
import { publishCreatedChapterNote } from './chapterNotesCache';

type ChapterNotesMutation = { type: 'create'; note: Note } | { type: 'update' | 'delete' };

// Locale and Bible filters change a read's representation, not which account's
// writes it reflects. Keep all other headers in the match, including app and
// installation overrides. These keys are produced by useQueryKeyBase.
function refreshScope(key: readonly unknown[]): string {
  // SAFETY: Matching SDK resource keys use useQueryKeyBase, whose fourth
  // segment is serializeAdditionalHeaders output (JSON text or null).
  const serializedHeaders = key[3] as string | null;
  const headers: [string, string][] = JSON.parse(serializedHeaders ?? '[]');
  return JSON.stringify([
    ...key.slice(0, 3),
    headers.filter(([name]) => name.toLowerCase() !== 'accept-language'),
  ]);
}

/** Capture the provider and account whose active reads a successful write should refresh. */
export function useRefreshAfterNoteMutation(): (
  accessToken: string,
) => ((mutation: ChapterNotesMutation) => void) | undefined {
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

      const scope = refreshScope(keyBase);
      return (mutation) => {
        // Writes can move or remove attachments. Refresh each displayed scope for
        // this account and mark any previously visited scopes stale.
        for (const resource of ['chapterNotes', 'highlights']) {
          const filters = {
            predicate: (query: { queryKey: readonly unknown[] }) =>
              query.queryKey[keyBase.length] === resource &&
              query.queryKey[keyBase.length + 1] === account &&
              refreshScope(query.queryKey) === scope,
          };
          if (resource === 'chapterNotes' && mutation.type === 'create') {
            void publishCreatedChapterNote(queryClient, filters, mutation.note);
          } else {
            void refreshQueries(queryClient, filters, true);
          }
        }
      };
    },
    [account, keyBase, queryClient],
  );
}
