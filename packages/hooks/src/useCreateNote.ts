'use client';

import { useCallback, useMemo } from 'react';
import { NotesClient, type CreateNote, type Note } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Creates a note using the caller's captured access token.
 * When that token is verified for the signed-in account's `write_notes` access
 * at the start, success refreshes its active chapter Notes and highlights in
 * the same provider and marks its other matching cached reads stale. Confirmed
 * creates stay visible until the chapter collection includes them.
 */
export function useCreateNote(): (note: CreateNote, accessToken: string) => Promise<Note> {
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const prepareRefresh = useRefreshAfterNoteMutation();
  return useCallback(
    async (note, accessToken) => {
      if (!accessToken?.trim()) throw new Error('An access token is required to create a note');
      const refresh = prepareRefresh(accessToken);
      const saved = await client.createNote(note, accessToken);
      refresh?.({
        type: 'create',
        note: { ...saved, passage: saved.passage === undefined ? note.passage : saved.passage },
      });
      return saved;
    },
    [client, prepareRefresh],
  );
}
