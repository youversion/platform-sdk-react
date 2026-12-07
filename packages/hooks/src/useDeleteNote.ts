'use client';

import { useCallback, useMemo } from 'react';
import { getHttpStatus, NotesClient } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/**
 * Deletes a note using the caller's captured access token.
 * With a provider query client and a token matching the identified account's
 * stored `write_notes` grant, a confirmed deletion refreshes chapter notes and highlights.
 * In that context, a transport failure, 5xx, or 404 response triggers one more
 * request using the same token. The exact-note GET requires `read_notes`. A 404 confirms
 * deletion and resolves the promise. Otherwise the original DELETE error is
 * thrown. The extra GET can add another request timeout.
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
        // Confirm ambiguous failures and retries that find the note already missing.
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
