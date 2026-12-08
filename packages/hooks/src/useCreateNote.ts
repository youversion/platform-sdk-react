'use client';

import { useCallback, useMemo } from 'react';
import { NotesClient, type CreateNote, type Note } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Creates a note using the caller's captured access token.
 * Successful writes re-read chapter Notes and highlights for the captured account.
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
      refresh?.();
      return saved;
    },
    [client, prepareRefresh],
  );
}
