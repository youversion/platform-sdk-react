import {
  getHttpStatus,
  YouVersionPlatformConfiguration,
  type AuthSessionChange,
} from '@youversion/platform-core';
import type { QueryClient } from '@tanstack/react-query';

/** Keep the Notes marker and account independent of the provider key base's length. */
export function chapterNotesKey(
  keyBase: readonly unknown[],
  account: string | null,
): readonly unknown[] {
  return ['chapterNotes', account, ...keyBase];
}

function readChapterNotesAccount(key: readonly unknown[]): string | null | undefined {
  if (key[0] !== 'chapterNotes') return undefined;
  // SAFETY: chapterNotesKey owns the marker and account prefix of this private tuple.
  return key[1] as string | null;
}

/** Evict private Notes on access loss, including while no Notes reader is mounted. */
export function subscribeToChapterNotesRevocation(client: QueryClient): () => void {
  function removeRevokedNotes(change?: AuthSessionChange): void {
    for (const query of client.getQueryCache().getAll()) {
      const account = readChapterNotesAccount(query.queryKey);
      if (account === undefined) continue;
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
      readChapterNotesAccount(event.query.queryKey) === undefined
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
