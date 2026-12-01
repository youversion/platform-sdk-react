'use client';

import { useContext, useEffect, useMemo } from 'react';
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

/** Reads a complete chapter's Notes snapshot for the identified account with `read_notes`. */
export function useChapterNotes(
  { version_id, passage_id }: ChapterNotesOptions,
  options?: UseApiDataOptions,
): UseChapterNotesResult {
  const override = useHookOverride('useChapterNotes');
  const auth = useContext(YouVersionAuthContext);
  const scope = useUserScope();
  const account = auth?.userInfo?.userId || null;
  const token =
    account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
  const keyBase = useQueryKeyBase();
  const queryClient = useInternalQueryClient();
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const chapter = parseUsfmReference(passage_id);
  const accountKey = [...keyBase, 'chapterNotes', scope];
  const chapterKey = [...accountKey, auth?.accountRevision ?? 0, version_id, passage_id];

  useEffect(() => {
    if (account && !token) {
      // A re-grant must read fresh data, including previously visited chapters.
      queryClient.removeQueries({ queryKey: [...keyBase, 'chapterNotes', account] });
    }
  }, [account, token, queryClient, keyBase]);

  const { data, error, loading, refetch } = useApiData(
    chapterKey,
    async ({ signal }) => {
      if (!token || !account) throw new Error('Read Notes access is required');
      const notes = new Map<string, Note>();
      const visited = new Set<string>();
      let page_token: string | null = null;
      try {
        do {
          const page = await client.getNotes({ version_id, passage_id, page_token }, token);
          signal.throwIfAborted();
          if (!YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes')) {
            queryClient.setQueriesData<Note[]>({ queryKey: accountKey }, []);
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
        const status = getHttpStatus(error);
        if (!signal.aborted && (status === 401 || status === 403)) {
          // A Notes denial clears the account's snapshots. A Bible preflight failure affects one key.
          const deniedNotes = error instanceof Error && NotesClient.isListAccessDenied(error);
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
      enabled:
        !override &&
        !!token &&
        scope !== null &&
        chapter !== null &&
        chapter.verses.length === 0 &&
        version_id > 0 &&
        options?.enabled !== false,
      keepPreviousData: false,
      restartInitialFetchOnRefetch: true,
    },
  );

  if (override) return override({ version_id, passage_id }, options);
  const status = getHttpStatus(error);
  return { notes: status === 401 || status === 403 ? null : data, error, loading, refetch };
}
