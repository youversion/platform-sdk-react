'use client';

import { useCallback, useMemo } from 'react';
import { NotesClient } from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useRefreshAfterNoteMutation } from './internal/useRefreshAfterNoteMutation';

/** Deletes a note using the caller's captured access token. */
export function useDeleteNote(): (id: string, accessToken: string) => Promise<void> {
  const apiClient = useApiClient();
  const client = useMemo(() => new NotesClient(apiClient), [apiClient]);
  const prepareRefresh = useRefreshAfterNoteMutation();
  return useCallback(
    async (id, accessToken) => {
      if (!accessToken?.trim()) throw new Error('An access token is required to delete a note');
      const refresh = prepareRefresh(accessToken);
      await client.deleteNote(id, accessToken);
      refresh?.();
    },
    [client, prepareRefresh],
  );
}
