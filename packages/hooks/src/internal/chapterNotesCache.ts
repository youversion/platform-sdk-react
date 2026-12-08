import { getHttpStatus, YouVersionPlatformConfiguration } from '@youversion/platform-core';
import type { QueryClient } from '@tanstack/react-query';

/** Evict private Notes on access loss, including while no Notes reader is mounted. */
export function subscribeToChapterNotesRevocation(client: QueryClient): () => void {
  function removeRevokedNotes(): void {
    client.removeQueries({
      predicate: ({ queryKey }) => {
        if (queryKey.at(-5) !== 'chapterNotes') return false;
        // SAFETY: useChapterNotes owns this key shape; this segment is its account scope.
        const account = queryKey.at(-4) as string | null;
        return !YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
      },
    });
  }
  const unsubscribeAuth =
    YouVersionPlatformConfiguration.subscribeToAuthSessionChanges(removeRevokedNotes);
  const unsubscribeErrors = client.getQueryCache().subscribe((event) => {
    if (
      event.type !== 'updated' ||
      event.action.type !== 'error' ||
      event.query.queryKey.at(-5) !== 'chapterNotes'
    )
      return;
    const status = getHttpStatus(event.action.error);
    if (status !== 401 && status !== 403) return;
    // Active observers need the failure status until retry. Keep that metadata,
    // but discard the snapshot without replacing it with an invented empty list.
    event.query.setState({ data: undefined, dataUpdatedAt: 0 });
    client.removeQueries({ queryKey: event.query.queryKey, exact: true, type: 'inactive' });
  });
  removeRevokedNotes();
  return () => {
    unsubscribeAuth();
    unsubscribeErrors();
  };
}
