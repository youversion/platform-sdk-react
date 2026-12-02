import { YouVersionPlatformConfiguration } from '@youversion/platform-core';
import type { Query, QueryClient } from '@tanstack/react-query';

type ChapterNotesGrants = WeakMap<Query, { account: string; token: string; context: string }>;

// The CommonJS hook and test-utils provider bundles share a query client. They
// also need the same grant map so the provider can evict Notes fetched by the hook.
const CHAPTER_NOTES_GRANTS_KEY = Symbol.for('@youversion/platform-react-hooks/chapterNotesGrants');

interface ChapterNotesGrantsRegistry {
  [key: symbol]: ChapterNotesGrants | undefined;
}

// SAFETY: only the private symbol above is read and written on this registry.
const registry = globalThis as ChapterNotesGrantsRegistry;
export const chapterNotesGrants: ChapterNotesGrants =
  registry[CHAPTER_NOTES_GRANTS_KEY] ?? new WeakMap();
registry[CHAPTER_NOTES_GRANTS_KEY] = chapterNotesGrants;

/** Evict private Notes even when the provider has no mounted Notes readers. */
export function subscribeToChapterNotesRevocation(client: QueryClient): () => void {
  function removeRevokedNotes(): void {
    client.removeQueries({
      predicate: (query) => {
        const grant = chapterNotesGrants.get(query);
        return (
          grant !== undefined &&
          !YouVersionPlatformConfiguration.getOAuthAccessToken(grant.account, 'read_notes')
        );
      },
    });
  }

  const unsubscribe =
    YouVersionPlatformConfiguration.subscribeToAuthSessionChanges(removeRevokedNotes);
  removeRevokedNotes();
  return unsubscribe;
}
