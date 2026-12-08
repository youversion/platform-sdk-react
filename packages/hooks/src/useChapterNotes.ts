'use client';

import { useContext, useMemo, useSyncExternalStore } from 'react';
import {
  getHttpStatus,
  NotesClient,
  YouVersionAPIUsers,
  parseUsfmReference,
  YouVersionPlatformConfiguration,
  type Note,
  type Collection,
  type GetNotesOptions,
} from '@youversion/platform-core';
import { YouVersionAuthContext } from './context/YouVersionAuthContext';
import { useApiClient } from './internal/useApiClient';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useUserScope } from './internal/useUserScope';
import { useApiData, type UseApiDataOptions } from './useApiData';
import { useHookOverride } from './useHookOverride';
import type { UseNamedQueryResult } from './useQueryResult';

export type UseChapterNotesOptions = {
  /** Bible version whose chapter Notes should be loaded. */
  version_id: number;
  /** Chapter-only USFM reference, e.g. `JHN.1`. Verse, range, or malformed references leave reads idle. */
  passage_id: string;
};
export type UseChapterNotesResult = UseNamedQueryResult<'notes', Note[]>;

/** Reads a complete chapter's Notes snapshot for the identified account with `read_notes`. */
export function useChapterNotes(
  { version_id, passage_id }: UseChapterNotesOptions,
  options?: UseApiDataOptions,
): UseChapterNotesResult {
  const override = useHookOverride('useChapterNotes');
  const auth = useContext(YouVersionAuthContext);
  const scope = useUserScope();
  const account = auth?.userInfo?.userId || null;
  const token = useSyncExternalStore(
    YouVersionPlatformConfiguration.subscribeToAuthSessionChanges,
    () =>
      account &&
      YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') &&
      (YouVersionPlatformConfiguration.getOAuthAuthorizationId(account) ?? 'legacy'),
    () => null,
  );
  const queryClient = useInternalQueryClient();
  const keyBase = useQueryKeyBase();
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const chapter = parseUsfmReference(passage_id);
  const revision = auth?.accountRevision ?? 0;
  const chapterKey = [...keyBase, 'chapterNotes', scope, [revision, token], version_id, passage_id];
  const enabled =
    !override &&
    !!token &&
    scope !== null &&
    chapter !== null &&
    chapter.verses.length === 0 &&
    version_id > 0 &&
    options?.enabled !== false;

  const { data, error, loading, refetch } = useApiData(
    chapterKey,
    async ({ signal }) => {
      let requestToken =
        account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
      if (!requestToken || !account) throw new Error('Read Notes access is required');
      const authorizationId = YouVersionPlatformConfiguration.getOAuthAuthorizationId(account);
      let retried = false;
      const notes = new Map<string, Note>();
      const visited = new Set<string>();
      let page_token: string | null = null;
      do {
        const filters: GetNotesOptions = { version_id, passage_id, page_token };
        const page: Collection<Note> = await client
          .getNotes(filters, requestToken)
          .catch(async (error) => {
            if (
              !NotesClient.isListUnauthorized(error) ||
              retried ||
              auth?.isHostControlled !== false ||
              apiClient.config.appKey !== YouVersionPlatformConfiguration.appKey ||
              (apiClient.config.apiHost || 'api.youversion.com') !==
                YouVersionPlatformConfiguration.apiHost
            )
              throw error;
            signal.throwIfAborted();
            const currentToken = YouVersionPlatformConfiguration.getOAuthAccessToken(
              account,
              'read_notes',
            );
            if (
              !currentToken ||
              YouVersionPlatformConfiguration.getOAuthAuthorizationId(account) !== authorizationId
            )
              throw error;
            // Hide the failed snapshot while this same read recovers; keep its promise alive.
            queryClient
              .getQueryCache()
              .find({ queryKey: chapterKey, exact: true })
              ?.setData(undefined, { manual: true, updatedAt: 0 });
            retried = true;
            if (
              currentToken === requestToken &&
              !(await YouVersionAPIUsers.refreshTokenIfNeeded(true))
            )
              throw error;
            signal.throwIfAborted();
            requestToken = YouVersionPlatformConfiguration.getOAuthAccessToken(
              account,
              'read_notes',
            );
            if (
              !requestToken ||
              YouVersionPlatformConfiguration.getOAuthAuthorizationId(account) !== authorizationId
            )
              throw error;
            return client.getNotes(filters, requestToken);
          });
        signal.throwIfAborted();
        for (const note of page.data) {
          if (!notes.has(note.id)) notes.set(note.id, note);
        }
        page_token = page.next_page_token || null;
        if (page_token !== null) {
          if (visited.has(page_token)) throw new Error('Repeated Notes page token');
          visited.add(page_token);
        }
      } while (page_token !== null);
      return Array.from(notes.values());
    },
    {
      enabled,
      keepPreviousData: false,
      restartInitialFetchOnRefetch: true,
    },
  );

  if (override) return override({ version_id, passage_id }, options);
  const status = getHttpStatus(error);
  return { notes: status === 401 || status === 403 ? null : data, error, loading, refetch };
}
