import {
  getHttpStatus,
  YouVersionPlatformConfiguration,
  type AuthSessionChange,
} from '@youversion/platform-core';
import type { QueryClient } from '@tanstack/react-query';

/** Evict private Notes on access loss, including while no Notes reader is mounted. */
export function subscribeToChapterNotesRevocation(client: QueryClient): () => void {
  function removeRevokedNotes(change?: AuthSessionChange): void {
    for (const query of client.getQueryCache().getAll()) {
      if (query.queryKey[5] !== 'chapterNotes') continue;
      // SAFETY: useChapterNotes owns this private tuple and account segment.
      const account = query.queryKey[6] as string | null;
      const canRead = YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes');
      if (canRead && change?.notesAccessLostFor !== account && change?.notesAccessLostFor !== null)
        continue;
      if (query.getObserversCount() === 0)
        client.removeQueries({ queryKey: query.queryKey, exact: true });
      else {
        query.reset();
        // A queued scope-loss event may arrive after the same account was reauthorized.
        if (canRead && !change?.notesRevocationFailed)
          void client.invalidateQueries({ queryKey: query.queryKey, exact: true });
      }
    }
  }
  const unsubscribeAuth =
    YouVersionPlatformConfiguration.subscribeToAuthSessionChanges(removeRevokedNotes);
  const unsubscribeErrors = client.getQueryCache().subscribe((event) => {
    if (
      event.type !== 'updated' ||
      event.action.type !== 'error' ||
      event.query.queryKey[5] !== 'chapterNotes'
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
