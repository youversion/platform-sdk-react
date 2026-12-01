'use client';

import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Query } from '@tanstack/react-query';
import {
  getHttpStatus,
  NotesClient,
  parseUsfmReference,
  YouVersionPlatformConfiguration,
  type Note,
} from '@youversion/platform-core';
import { YouVersionAuthContext } from './context/YouVersionAuthContext';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { useApiClient } from './internal/useApiClient';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useUserScope } from './internal/useUserScope';
import { useApiData, type UseApiDataOptions } from './useApiData';
import { useHookOverride } from './useHookOverride';
import type { UseNamedQueryResult } from './useQueryResult';

export type ChapterNotesOptions = { version_id: number; passage_id: string };
export type UseChapterNotesResult = UseNamedQueryResult<'notes', Note[]>;

// Keep credentials off the query key. The query shares this marker across observers.
const queryGrants = new WeakMap<Query, string>();

function subscribeToAuthSessionChanges(listener: () => void): () => void {
  return YouVersionPlatformConfiguration.subscribeToAuthSessionChanges(listener);
}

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
    subscribeToAuthSessionChanges,
    () => account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes'),
    () => null,
  );
  const keyBase = useQueryKeyBase();
  const queryClient = useInternalQueryClient();
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const chapter = parseUsfmReference(passage_id);
  const accountKey = useMemo(() => [...keyBase, 'chapterNotes', scope], [keyBase, scope]);
  const revision = auth?.accountRevision ?? 0;
  const chapterKey = useMemo(
    () => [...accountKey, revision, version_id, passage_id],
    [accountKey, revision, version_id, passage_id],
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
    if (account && !token) {
      // A re-grant must read fresh data, including previously visited chapters.
      queryClient.removeQueries({ queryKey: [...keyBase, 'chapterNotes', account] });
    }
    if (!enabled || !account || !token) return;
    const filter = { queryKey: chapterKey, exact: true };
    const query = queryClient.getQueryCache().find(filter);
    const previous = query && queryGrants.get(query);
    if (!query || !previous || previous === token) return;
    // Cancel an older grant's work without dropping the settled chapter snapshot.
    queryGrants.set(query, token);
    void queryClient.cancelQueries(filter).then(() => {
      if (YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') === token) {
        void queryClient.invalidateQueries(filter, { cancelRefetch: false });
      }
    });
  }, [account, token, queryClient, keyBase, chapterKey, enabled]);

  const { data, error, loading, refetch } = useApiData(
    chapterKey,
    async ({ signal }) => {
      const requestToken =
        account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
      if (!requestToken || !account) throw new Error('Read Notes access is required');
      const filter = { queryKey: chapterKey, exact: true };
      const query = queryClient.getQueryCache().find(filter);
      if (query) queryGrants.set(query, requestToken);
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
        signal.throwIfAborted();
        if (
          YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') !==
          requestToken
        ) {
          // The retryer discards this outcome while keeping any previously settled data.
          void queryClient.cancelQueries(filter);
          throw error;
        }
        const status = getHttpStatus(error);
        if (status === 401 || status === 403) {
          // A Notes denial clears the account's snapshots. A Bible preflight failure affects one key.
          const deniedNotes = error instanceof Error && NotesClient.isListAccessDenied(error);
          if (deniedNotes) {
            // Cancellation reverts sibling reads synchronously. Clear their data after that revert.
            void queryClient.cancelQueries({
              queryKey: accountKey,
              predicate: (entry) => entry !== query,
            });
          }
          queryClient.setQueriesData<Note[]>(
            { queryKey: deniedNotes ? accountKey : chapterKey, exact: !deniedNotes },
            [],
          );
        }
        throw error;
      }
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
