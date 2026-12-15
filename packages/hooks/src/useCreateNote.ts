'use client';

import { useCallback, useMemo } from 'react';
import { NotesClient, type CreateNote, type Note } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Creates a note using the caller's captured access token.
 * Successful writes re-read matching chapter Notes and highlights only when the
 * token matches the provider account's stored write grant. Other callers own refetch.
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
