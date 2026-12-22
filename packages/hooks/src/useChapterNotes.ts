'use client';

import { useContext, useMemo, useSyncExternalStore } from 'react';
import {
  getHttpStatus,
  NotesClient,
  parseUsfmReference,
  YouVersionPlatformConfiguration,
  type Note,
} from '@youversion/platform-core';
import { YouVersionAuthContext } from './context/YouVersionAuthContext';
import { useApiClient } from './internal/useApiClient';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useUserScope } from './internal/useUserScope';
import { chapterNotesKey } from './internal/chapterNotesCache';
import { useApiData, type UseApiDataOptions } from './useApiData';
import { useHookOverride } from './useHookOverride';
import type { UseNamedQueryResult } from './useQueryResult';

export type UseChapterNotesOptions = {
  /** Bible version whose chapter Notes should be loaded. */
  version_id: number;
  /** Chapter-only USFM reference, e.g. `JHN.1`. Verse, range, or malformed references leave reads idle. */
  passage_id: string;
};
export type ChapterNotesReadOptions = UseApiDataOptions & {
  /** Report loading during background refreshes while keeping cached notes visible. Defaults to false. */
  loadingDuringRefresh?: boolean;
};
export type UseChapterNotesResult = UseNamedQueryResult<'notes', Note[]>;

/** Reads a complete chapter's Notes snapshot for the identified account with `read_notes`. */
export function useChapterNotes(
  { version_id, passage_id }: UseChapterNotesOptions,
  options?: ChapterNotesReadOptions,
): UseChapterNotesResult {
  const override = useHookOverride('useChapterNotes');
  const auth = useContext(YouVersionAuthContext);
  const scope = useUserScope();
  const account = auth?.userInfo?.userId || null;
  const canReadNotes = useSyncExternalStore(
    YouVersionPlatformConfiguration.subscribeToAuthSessionChanges,
    () =>
      Boolean(
        account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes'),
      ),
    () => false,
  );
  const keyBase = useQueryKeyBase();
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const chapter = parseUsfmReference(passage_id);
  const revision = auth?.accountRevision ?? 0;
  const chapterKey = [...chapterNotesKey(keyBase, scope), revision, version_id, passage_id];
  const enabled =
    !override &&
    canReadNotes &&
    scope !== null &&
    chapter !== null &&
    chapter.verses.length === 0 &&
    version_id > 0 &&
    options?.enabled !== false;

  const { data, error, loading, refetch } = useApiData(
    chapterKey,
    async ({ signal }) => {
      const requestToken =
        account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
      if (!requestToken || !account) throw new Error('Read Notes access is required');
      const notes = new Map<string, Note>();
      const visited = new Set<string>();
      let page_token: string | null = null;
      do {
        const page = await client.getNotes({ version_id, passage_id, page_token }, requestToken);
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
      loadingDuringRefresh: options?.loadingDuringRefresh,
    },
  );

  if (override) return override({ version_id, passage_id }, options);
  const status = getHttpStatus(error);
  return {
    notes: !canReadNotes || status === 401 || status === 403 ? null : data,
    error,
    loading,
    refetch,
  };
}
