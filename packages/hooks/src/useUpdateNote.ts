'use client';

import { useCallback, useMemo } from 'react';
import { NotesClient, type Note, type UpdateNote } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Updates a note using the caller's captured access token.
 * Successful writes refresh matching highlights. Creates update chapter Notes
 * directly; updates and deletes re-read them. Requires verified account access.
 */
export function useUpdateNote(): (
  id: string,
  note: UpdateNote,
  accessToken: string,
) => Promise<Note> {
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const prepareRefresh = useRefreshAfterNoteMutation();
  return useCallback(
    async (id, note, accessToken) => {
      if (!accessToken?.trim()) throw new Error('An access token is required to update a note');
      const refresh = prepareRefresh(accessToken);
      const saved = await client.updateNote(id, note, accessToken);
      refresh?.({ type: 'update', note: saved });
      return saved;
    },
    [client, prepareRefresh],
  );
}
