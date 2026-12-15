'use client';

import { useCallback, useMemo } from 'react';
import { getHttpStatus, NotesClient } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Deletes a note using the caller's captured access token.
 * With a provider query client and a token matching the identified account's
 * stored `write_notes` grant, a confirmed deletion refreshes chapter notes and highlights.
 * In that context, a DELETE 404 also resolves because the note is already
 * absent for the account. Other errors propagate to the caller.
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
        if (!refresh || getHttpStatus(error) !== 404) throw error;
      }
      refresh?.();
    },
    [client, prepareRefresh],
  );
}
