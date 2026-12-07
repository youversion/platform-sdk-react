import {
  getHttpStatus,
  NotesClient,
  parseUsfmReference,
  YouVersionPlatformConfiguration,
  type ApiConfig,
  type Note,
} from '@youversion/platform-core';
import type { Query, QueryClient, QueryFilters, QueryKey } from '@tanstack/react-query';

type ChapterNotesGrants = WeakMap<
  Query,
  {
    account: string;
    token: string;
    context: string;
    startedWithoutSnapshot: boolean;
    denied?: boolean;
  }
>;

// Both bundles use the same private query client. Keep their tracking state on
// that client so CommonJS providers can revoke Notes read by ESM hooks.
const CHAPTER_NOTES_GRANTS_KEY = Symbol.for('@youversion/platform-react-hooks/chapterNotesGrants');

type ChapterNotesQueryClient = QueryClient & {
  [CHAPTER_NOTES_GRANTS_KEY]?: ChapterNotesGrants;
};

function getChapterNotesGrants(client: QueryClient): ChapterNotesGrants {
  // SAFETY: only this private symbol is attached to the SDK-owned client, and
  // every bundle stores the same WeakMap type there.
  const owner = client as ChapterNotesQueryClient;
  return (owner[CHAPTER_NOTES_GRANTS_KEY] ??= new WeakMap());
}

/** Publish the confirmed create; the next complete read remains authoritative. */
export async function publishCreatedChapterNote(
  client: QueryClient,
  filters: QueryFilters,
  note: Note,
): Promise<void> {
  const chapterNotesGrants = getChapterNotesGrants(client);
  // Initial paged reads merge confirmed creates and must finish collecting older
  // notes, even when an earlier create has already populated their cache.
  const settledReads: QueryFilters = {
    ...filters,
    predicate: (query) =>
      (!filters.predicate || filters.predicate(query)) &&
      !chapterNotesGrants.get(query)?.startedWithoutSnapshot,
  };
  const interrupted = new Set(
    client
      .getQueryCache()
      .findAll(settledReads)
      .filter((query) => query.state.fetchStatus === 'fetching' && query.state.data !== undefined),
  );
  await client.cancelQueries(settledReads);
  for (const query of client.getQueryCache().findAll(filters)) {
    const grant = chapterNotesGrants.get(query);
    if (
      !grant ||
      grant.denied ||
      YouVersionPlatformConfiguration.getOAuthAccessToken(grant.account, 'read_notes') !==
        grant.token
    )
      continue;
    const overlaps =
      note.passage?.version_id === query.queryKey.at(-2) &&
      note.passage?.passage_id.split('+').some((id) => {
        const reference = parseUsfmReference(id);
        return reference && `${reference.book}.${reference.chapter}` === query.queryKey.at(-1);
      });
    if (!overlaps) continue;
    client.setQueryData<Note[]>(query.queryKey, (notes = []) => [
      note,
      ...notes.filter((entry) => entry.id !== note.id),
    ]);
  }
  await client.invalidateQueries({ ...filters, refetchType: 'none' });
  // Cancellation restores the pre-refresh snapshot. Resume interrupted reads so
  // edits, deletions, and access-denial recovery still reach an authoritative read.
  await client.invalidateQueries(
    { predicate: (query) => interrupted.has(query) },
    { cancelRefetch: false },
  );
}

/** Revalidate a tracked chapter when its verified token rotates, retaining settled data. */
export function revalidateChapterNotesOnTokenChange(
  client: QueryClient,
  queryKey: QueryKey,
  account: string,
  token: string,
): void {
  const chapterNotesGrants = getChapterNotesGrants(client);
  const filter = { queryKey, exact: true };
  const query = client.getQueryCache().find(filter);
  const previous = query && chapterNotesGrants.get(query);
  if (!query || !previous || previous.token === token) return;
  chapterNotesGrants.set(query, { ...previous, token });
  void client.cancelQueries(filter).then(() => {
    if (YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') === token) {
      void client.invalidateQueries(filter, { cancelRefetch: false });
    }
  });
}

interface ChapterNotesRead {
  account: string;
  token: string;
  config: ApiConfig;
  revision: number;
}

interface TrackedChapterNotesRead {
  complete(): void;
  handleReadError(cause: unknown, signal: AbortSignal): Promise<void> | undefined;
}

/** Track one read and bind its error cleanup to the originating query and authorization. */
export function trackChapterNotesRead(
  client: QueryClient,
  queryKey: QueryKey,
  { account, token, config, revision }: ChapterNotesRead,
): TrackedChapterNotesRead {
  const chapterNotesGrants = getChapterNotesGrants(client);
  // Match effective request identity, including supported header overrides.
  // Locale and Bible filters partition results without granting Notes access.
  const headers = new Headers({
    'X-YVP-App-Key': config.appKey,
    ...(config.installationId && { 'X-YVP-Installation-Id': config.installationId }),
    ...config.additionalHeaders,
  });
  const context = JSON.stringify([
    headers.get('X-YVP-App-Key'),
    // Normalize host case/default HTTPS port without merging distinct base paths.
    new URL(`https://${config.apiHost || 'api.youversion.com'}/`).href,
    headers.get('X-YVP-Installation-Id'),
    revision,
  ]);
  const filter = { queryKey, exact: true };
  const query = client.getQueryCache().find(filter);
  const previous = query && chapterNotesGrants.get(query);
  if (query)
    chapterNotesGrants.set(query, {
      account,
      token,
      context,
      startedWithoutSnapshot: query.state.data === undefined,
      denied:
        previous?.account === account && previous.context === context ? previous.denied : undefined,
    });
  const isRetired = () =>
    query !== undefined &&
    (client.getQueryCache().get(query.queryHash) !== query || !chapterNotesGrants.has(query));

  return {
    complete() {
      const grant = query && !isRetired() && chapterNotesGrants.get(query);
      if (grant) grant.denied = false;
    },
    handleReadError(cause: unknown, signal: AbortSignal) {
      const status = getHttpStatus(cause);
      const deniedNotes = cause instanceof Error && NotesClient.isListAccessDenied(cause);
      // Transport may finish after cancellation. A current grant's Notes denial still clears it.
      if (!deniedNotes) signal.throwIfAborted();
      if (isRetired()) return;
      if (YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') !== token) {
        // The retryer discards this outcome while keeping any previously settled data.
        if (!signal.aborted) void client.cancelQueries(filter);
        return;
      }
      if (status === 401 || status === 403) {
        // A Notes denial clears matching snapshots. A Bible preflight failure affects one key.
        const matchesAuthorization = (entry: Query) => {
          const grant = chapterNotesGrants.get(entry);
          return grant?.account === account && grant.context === context;
        };
        if (deniedNotes) {
          // A fulfilled sibling can still be committing its result. Cancel and
          // settle matching reads before clearing, then recheck the authorization.
          return client
            .cancelQueries({
              // A replacement fetch reuses the Query after this attempt is canceled.
              predicate: (entry) =>
                (entry !== query || signal.aborted) && matchesAuthorization(entry),
            })
            .then(() => {
              if (isRetired()) return;
              if (
                YouVersionPlatformConfiguration.getOAuthAccessToken(account, 'read_notes') !== token
              ) {
                if (!signal.aborted) void client.cancelQueries(filter);
                return;
              }
              for (const entry of client
                .getQueryCache()
                .findAll({ predicate: matchesAuthorization })) {
                const grant = chapterNotesGrants.get(entry);
                if (grant) {
                  grant.denied = true;
                }
              }
              client.setQueriesData<Note[]>({ predicate: matchesAuthorization }, []);
            });
        }
        const grant = query && chapterNotesGrants.get(query);
        if (grant) {
          grant.denied = true;
        }
        client.setQueriesData<Note[]>(filter, []);
      }
      return;
    },
  };
}

/** Evict private Notes even when the provider has no mounted Notes readers. */
export function subscribeToChapterNotesRevocation(client: QueryClient): () => void {
  const chapterNotesGrants = getChapterNotesGrants(client);
  function removeRevokedNotes(): void {
    client.removeQueries({
      predicate: (query) => {
        const grant = chapterNotesGrants.get(query);
        if (
          !grant ||
          YouVersionPlatformConfiguration.getOAuthAccessToken(grant.account, 'read_notes')
        )
          return false;
        // Retire old reads even if a later authorization reuses the same token.
        chapterNotesGrants.delete(query);
        return true;
      },
    });
  }

  const unsubscribe =
    YouVersionPlatformConfiguration.subscribeToAuthSessionChanges(removeRevokedNotes);
  removeRevokedNotes();
  return unsubscribe;
}
