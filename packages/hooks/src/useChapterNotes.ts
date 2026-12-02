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
import { chapterNotesGrants } from './internal/chapterNotesCache';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { useApiClient } from './internal/useApiClient';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useUserScope } from './internal/useUserScope';
import { useApiData, type UseApiDataOptions } from './useApiData';
import { useHookOverride } from './useHookOverride';
import type { UseNamedQueryResult } from './useQueryResult';

export type ChapterNotesOptions = { version_id: number; passage_id: string };
export type UseChapterNotesResult = UseNamedQueryResult<'notes', Note[]>;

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
    if (!enabled || !account || !token) return;
    const filter = { queryKey: chapterKey, exact: true };
    const query = queryClient.getQueryCache().find(filter);
    const previous = query && chapterNotesGrants.get(query);
    if (!query || !previous || previous.token === token) return;
    // Cancel an older grant's work without dropping the settled chapter snapshot.
    chapterNotesGrants.set(query, { ...previous, token });
    void queryClient.cancelQueries(filter).then(() => {
      if (YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') === token) {
        void queryClient.invalidateQueries(filter, { cancelRefetch: false });
      }
    });
  }, [account, token, queryClient, chapterKey, enabled]);

  const { data, error, loading, refetch } = useApiData(
    chapterKey,
    async ({ signal }) => {
      const requestToken =
        account && YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
      if (!requestToken || !account) throw new Error('Read Notes access is required');
      // Match effective request identity, including supported header overrides.
      // Locale and Bible filters partition results without granting Notes access.
      const headers = new Headers({
        'X-YVP-App-Key': apiClient.config.appKey,
        'X-YVP-Installation-Id': apiClient.config.installationId || 'web-sdk-default',
        ...apiClient.config.additionalHeaders,
      });
      const authorizationContext = JSON.stringify([
        headers.get('X-YVP-App-Key'),
        apiClient.config.apiHost || 'api.youversion.com',
        headers.get('X-YVP-Installation-Id'),
        revision,
      ]);
      const filter = { queryKey: chapterKey, exact: true };
      const query = queryClient.getQueryCache().find(filter);
      if (query)
        chapterNotesGrants.set(query, {
          account,
          token: requestToken,
          context: authorizationContext,
        });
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
        const status = getHttpStatus(error);
        const deniedNotes =
          (status === 401 || status === 403) &&
          error instanceof Error &&
          NotesClient.isListAccessDenied(error);
        // Transport may finish after cancellation. A current grant's Notes denial still clears it.
        if (!deniedNotes) signal.throwIfAborted();
        if (
          YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') !==
          requestToken
        ) {
          // The retryer discards this outcome while keeping any previously settled data.
          if (!signal.aborted) void queryClient.cancelQueries(filter);
          throw error;
        }
        if (status === 401 || status === 403) {
          // A Notes denial clears the account's snapshots. A Bible preflight failure affects one key.
          const matchesAuthorization = (entry: Query) => {
            const grant = chapterNotesGrants.get(entry);
            return grant?.account === account && grant.context === authorizationContext;
          };
          if (deniedNotes) {
            // A fulfilled sibling can still be committing its result. Clear after it settles.
            await queryClient.cancelQueries({
              predicate: (entry) => entry !== query && matchesAuthorization(entry),
            });
            if (
              YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') !==
              requestToken
            ) {
              if (!signal.aborted) void queryClient.cancelQueries(filter);
              throw error;
            }
          }
          queryClient.setQueriesData<Note[]>(
            deniedNotes ? { predicate: matchesAuthorization } : filter,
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
