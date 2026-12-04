'use client';

import { useCallback, useMemo } from 'react';
import { NotesClient, type CreateNote, type Note } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Creates a note using the caller's captured access token.
 * Successful writes refresh matching highlights. Creates update chapter Notes
 * directly; updates and deletes re-read them. Requires verified account access.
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
