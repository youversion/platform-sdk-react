'use client';

import { useCallback, useMemo } from 'react';
import { getHttpStatus, NotesClient } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Deletes a note using the caller's captured access token.
 * Successful writes refresh matching highlights. Creates update chapter Notes
 * directly; updates and deletes re-read them. Requires verified account access.
 */
export function useDeleteNote(): (id: string, accessToken: string) => Promise<void> {
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const prepareRefresh = useRefreshAfterNoteMutation();
  return useCallback(
    async (id, accessToken) => {
      if (!accessToken?.trim()) throw new Error('An access token is required to delete a note');
      const refresh = prepareRefresh(accessToken);
      try {
        await client.deleteNote(id, accessToken);
      } catch (error) {
        const status = getHttpStatus(error);
        if (!refresh || (status !== undefined && status !== 404 && status < 500)) throw error;
        // A missing note after an ambiguous failure is a completed deletion.
        const missing = await client.getNote(id, accessToken).then(
          () => false,
          (readError) => getHttpStatus(readError) === 404,
        );
        if (!missing) throw error;
      }
      refresh?.({ type: 'delete' });
    },
    [client, prepareRefresh],
  );
}
