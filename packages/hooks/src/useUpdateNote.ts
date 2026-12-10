'use client';

import { useCallback, useMemo } from 'react';
import { getHttpStatus, NotesClient, type Note, type UpdateNote } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Updates a note using the caller's captured access token.
 * Successful writes re-read matching chapter Notes and highlights only when the
 * token matches the provider account's stored write grant. Other callers own refetch.
 * A PATCH 404 triggers the same scoped refresh and still rejects the update.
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
      try {
        const saved = await client.updateNote(id, note, accessToken);
        refresh?.();
        return saved;
      } catch (error) {
        if (getHttpStatus(error, { method: 'PATCH' }) === 404) refresh?.();
        throw error;
      }
    },
    [client, prepareRefresh],
  );
}
