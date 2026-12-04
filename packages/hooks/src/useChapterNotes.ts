'use client';

import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  getHttpStatus,
  NotesClient,
  parseUsfmReference,
  YouVersionPlatformConfiguration,
  type Note,
} from '@youversion/platform-core';
import { YouVersionAuthContext } from './context/YouVersionAuthContext';
import {
  revalidateChapterNotesOnTokenChange,
  trackChapterNotesRead,
} from './internal/chapterNotesCache';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { useApiClient } from './internal/useApiClient';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useUserScope } from './internal/useUserScope';
import { useApiData, type UseApiDataOptions } from './useApiData';
import { useHookOverride } from './useHookOverride';
import type { UseNamedQueryResult } from './useQueryResult';

export type ChapterNotesOptions = {
  /** Bible version whose chapter Notes should be loaded. */
  version_id: number;
  /** Chapter-only USFM reference, e.g. `JHN.1`. Verse, range, or malformed references leave reads idle. */
  passage_id: string;
};
export type UseChapterNotesResult = UseNamedQueryResult<'notes', Note[]>;

/** Reads a complete chapter's Notes snapshot for the identified account with `read_notes`. */
export function useChapterNotes(
  { version_id, passage_id }: ChapterNotesOptions,
  options?: UseApiDataOptions,
): UseChapterNotesResult {
  const override = useHookOverride('useChapterNotes');
  const auth = useContext(YouVersionAuthContext);
  const scope = useUserScope();
  const account = auth?.userInfo?.userId || null;
  const token = useSyncExternalStore(
    YouVersionPlatformConfiguration.subscribeToAuthSessionChanges,
    () => account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes'),
    () => null,
  );
  const keyBase = useQueryKeyBase();
  const queryClient = useInternalQueryClient();
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const chapter = parseUsfmReference(passage_id);
  const revision = auth?.accountRevision ?? 0;
  const chapterKey = useMemo(
    () => [...keyBase, 'chapterNotes', scope, revision, version_id, passage_id],
    [keyBase, scope, revision, version_id, passage_id],
  );
  const enabled =
    !override &&
    !!token &&
    scope !== null &&
    chapter !== null &&
    chapter.verses.length === 0 &&
    version_id > 0 &&
    options?.enabled !== false;

  useEffect(() => {
    if (!enabled || !account || !token) return;
    revalidateChapterNotesOnTokenChange(queryClient, chapterKey, account, token);
  }, [account, token, queryClient, chapterKey, enabled]);

  const { data, error, loading, refetch } = useApiData(
    chapterKey,
    async ({ signal }) => {
      const requestToken =
        account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
      if (!requestToken || !account) throw new Error('Read Notes access is required');
      const read = trackChapterNotesRead(queryClient, chapterKey, {
        account,
        token: requestToken,
        config: apiClient.config,
        revision,
      });
      const initialSnapshot = queryClient.getQueryData<Note[]>(chapterKey);
      const notes = new Map<string, Note>();
      const visited = new Set<string>();
      let page_token: string | null = null;
      try {
        do {
          const page = await client.getNotes({ version_id, passage_id, page_token }, requestToken);
          signal.throwIfAborted();
          if (
            YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') !==
            requestToken
          ) {
            throw new Error('Read Notes access changed during the request');
          }
          for (const note of page.data) {
            if (!notes.has(note.id)) notes.set(note.id, note);
          }
          page_token = page.next_page_token;
          if (page_token !== null) {
            if (visited.has(page_token)) throw new Error('Repeated Notes page token');
            visited.add(page_token);
          }
        } while (page_token !== null);
      } catch (error) {
        const cleanup = read.beginErrorCleanup(error, signal);
        if (cleanup) {
          await cleanup.siblingsSettled;
          cleanup.clearSnapshots();
        }
        throw error;
      }
      // A save can publish a confirmed create before this initial read finishes.
      // Merge that one read with the cache; later complete reads replace it normally.
      if (initialSnapshot === undefined) {
        for (const note of queryClient.getQueryData<Note[]>(chapterKey) ?? [])
          notes.set(note.id, note);
      }
      read.complete();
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
