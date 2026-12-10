# 6. TanStack Query backs the read layer

Date: 2026-08-24

## Status

Accepted

## Context

`useApiData` was a hand-rolled effect: every mount and every dep change refetched, nothing was cached, and disabling a query threw its data away. Revisiting a chapter re-blanked the reader; account data was cleared imperatively on auth changes, which is easy to get wrong once and leak one user's highlights to another.

## Decision

Rewrite `useApiData` on TanStack Query v5, exact-pinned (`5.101.4`, no caret) as a direct dependency of `@youversion/platform-react-hooks`. The `QueryClient` is private: created inside `YouVersionProvider` (one per provider instance, `retry: false`), never accepted as a prop, never exported. `useApiData` takes an explicit query key; key bases come from provider config via `useQueryKeyBase` — app key, API host, installation id, the serialized `additionalHeaders`, and the serialized Bible version filter from `YouVersionPlatformConfiguration` (the filter decides which versions a read may return, so a provider that tightens it reads a different key and never serves content cached under the looser filter) — and account-scoped hooks (`useHighlights`) add a user segment from `useUserScope`: the `userId` when a user is identified, `'anon'` when nobody is or can be signed in, and `null` when the account is not known yet (auth still loading, or a signed-in profile with no `userId` — the field is optional). A `null` scope disables the query, so an unidentified account never reads or writes a cache entry. The public hook contract — `{ data, loading, error, refetch }` — is unchanged; nothing TanStack-shaped is exported.

## Hook implementation

New data hooks call `useApiData([...useQueryKeyBase(), '<hookName>', ...params], fetchFn)`.
Use serializable key segments, without class instances. Account-scoped hooks append
`useUserScope()`, pass `keepPreviousData: false`, and disable the query when the
scope is `null`.

`useOrganizations` is the batch exception: `useApiData` wraps one `useQuery`, but
the batch needs one query per id. It calls `useQueries` with keys
`[...useQueryKeyBase(), 'organization', <id>]`, matching `useOrganization`, so
the hooks share cache entries. Growing the id list adds queries for new ids;
stale cached entries still revalidate on mount. Keep the `combine` callback stable
so TanStack Query memoizes it and the returned Map stays referentially stable.
No TanStack Query type reaches the public surface.

The cache is memory-only. `refetch` performs exact query invalidation. Highlight
writes stay outside this read layer, owned by the highlights machine, and refresh
via `refetch` after the write. Successful Notes mutations for the signed-in account
re-read matching active Highlights and chapter Notes after every create, update,
or delete, including the displayed chapter and Bible version. Matching inactive
reads are marked stale.
Writes never insert their response into cached GET lists. Refresh filters use the
captured provider-key prefix and account. Matching inactive lists are marked stale;
active lists are fetched again. Other locale or header partitions refresh on their
next mount, rather than being matched by parsing the serialized headers.

Highlight and chapter Notes refetch also restart an active initial read when it
has no cached result. That read may have started before the write and could
return outdated data; the restart fetches the post-write state. Settled cached
data stays visible during revalidation. Chapter Notes publish complete paginated
snapshots, never partial pages. Access loss removes the account's chapter Notes
queries, including while no Notes reader is mounted. A 401 or 403 discards the
failed snapshot rather than storing an invented empty list. Active readers retain
only the error metadata until retry; already inactive failed queries are removed.
A collection 401 surfaces the authentication error without removing Notes access
or refreshing and retrying the request. A later explicit refetch or normal read
can recover with current credentials.
Core retains an authorization identity on the stored OAuth binding so a delayed
403 cannot revoke a newer grant. Notes cache keys do not use that identity, and
token rotation does not separately refresh Notes. Historical
storage events still clear snapshots and cancel pending reads even if the grant
has already been restored by the time those events arrive.

Writes refresh reads; they never patch the cache. The code that issues a write
refetches or invalidates the affected queries once the write, or its batch,
settles. A patched entry, whether a mutation response or an empty list after a
401/403, can differ from a re-read and land in entries the write never touched,
such as another locale's key or a later session. Invalidation alone reuses a first read that is still in flight,
and that read may predate the write, so an affected first read must be cancelled
and restarted after the write, as `useApiData`'s `restartInitialFetchOnRefetch`
does. A released write hook keeps its documented contract: adding a refresh side
effect to it needs a changeset that names the effect and updated doc comments.

To refresh entries after a write, match a key prefix, such as
`{ queryKey: [...keyBase, '<hookName>', userScope] }`, with `keyBase` and
`userScope` read from `useQueryKeyBase()` and `useUserScope()` during render.
`useQueryKeyBase()` returns a new array on each render, so memoize a key captured
in a public callback to keep the callback's identity stable. A prefix selects only
the current headers and version filter; entries under other values refresh on
their next mount. Removal that must reach every partition, such as for lost
access, may use a predicate, built from a key definition shared with the hooks
that create those keys, so a change to the key base cannot break refreshes. A
feature that needs more than refetching, such as state attached to the `QueryClient` or its own stale tracking,
records here why refetching is not enough before it lands.

Each `YouVersionProvider` owns its client, so invalidating or removing entries
reaches only that provider. A change that every provider on the page must see,
such as lost read access, has to travel through an observable in core that every
provider subscribes to. None exists today; adding one is a design change recorded
here. Removing an account's entries is an exception to user-scoped keys (see
Why), and a PR that needs it records the exception here. Removal never patches in
an empty result, so a denied read never looks like an empty one. `removeQueries`
alone leaves mounted readers showing their last data, so removal must also hide
the private data from active readers while keeping the denial as their `error`,
evict inactive entries, and do both in every affected provider.

## Why

- **Direct dep, not peer.** A peer would push an infrastructure choice onto every consumer and invite version skew against our compat mapping. Exact pin: the mapping (`isPending`, masking, invalidation) is version-sensitive, and the repo's 3-day `minimumReleaseAge` makes floating ranges a supply-chain surface.
- **Private client.** Exposing the client (or accepting the host's) makes our query keys public API and lets a host's defaults (retries, persisters) rewrite our semantics. Cost accepted: an app already using TanStack Query carries a second client and cache copy — bounded, memory-only. The provider also does not render TanStack's `QueryClientProvider`: when the host's own `@tanstack/react-query` import resolves to the copy this package pins, that provider would shadow the host's client for every host component rendered inside the SDK tree. The client travels on a package-private context instead and reaches `useQuery`/`useQueries` as an explicit argument, so TanStack's context is never touched in either direction.
- **User-scoped keys, not imperative clearing.** With the user id in the key, serving one account's rows to another is structurally impossible and switch-back restores the previous account's cache instantly. Clearing on auth transitions had to be remembered at every transition; keys cannot be forgotten. The guarantee needs the `null` scope to hold: `'anon'` as a fallback for *unidentified* accounts would put two of them in one entry, which is the leak the keys exist to prevent. Not fetching is the safe answer — `useHighlights` is public and defaults to `enabled: true`, so it cannot rely on callers gating on a resolved profile.
- **Notes access revocation is a narrow exception to key-only isolation.** Account-scoped keys prevent one account from reading another account's Notes. They cannot represent the same account losing `read_notes`. Removing that account's Notes queries on access loss is required to stop showing its private data; it supplements, rather than replaces, account-scoped keys. A definitive Notes collection 403 removes only the local read grant for the unchanged SDK session, so every provider observes the revocation. Bible-version preflight failures do not remove the grant. The read captures its authorization before preflight and rechecks the live binding before a scope-only write, so an older denial cannot rewrite credentials or revoke a newer grant.
- **`retry: false`.** The pre-TQ layer never retried; TQ's default (3 retries with backoff) would delay error surfacing behind partner-visible repeat traffic.
- **`networkMode: 'always'`.** Hooks promise to attempt the request and report a transport failure as `error`. TQ's default pauses a fetch whenever the browser reports offline, which strands a first load at `loading: true` forever and, after a key change, leaves the previous key's data on screen with `loading: false` and no error — the reader would render the last chapter as though it were the requested one. The browser's offline signal is a hint, not a verdict; the request itself is the authority.
- **`refetchOnWindowFocus: false`.** TQ revalidates every mounted query when the tab regains focus; the pre-TQ layer did not, and a mounted reader holds several queries at once (version, books, chapter, highlights). For Bible content — which does not change while the reader is open — that is net-new partner-visible traffic buying nothing. Mount, key change, and `refetch` still revalidate, which is every point where staleness is actually reachable. Chosen over a blanket `staleTime`, which would also suppress revalidation on mount and re-enable and so weaken the cache contract below the pre-TQ layer's freshness.
- **`refetchOnReconnect` refetches errored reads only.** The option is the predicate `query.state.status === 'error'`. `networkMode: 'always'` makes TQ infer `refetchOnReconnect: false`, and with `retry: false` and focus refetch off, an errored read would then have no way back short of a remount or a page reload — reconnect is its recovery path. A settled read keeps its data and does not refetch, so a reconnect does not revalidate every mounted query at once (the same partner-traffic argument as focus).

## Consequences

Revisits render from cache with background revalidation; disabled queries mask (`data: null`) rather than drop their cache entry. Offline is not a distinct state: a request is always attempted and a failure surfaces through `error` (`networkMode: 'always'`). Across a key change, hooks keep returning the previous key's data with `loading: true` until the new data lands (`placeholderData: keepPreviousData`); the Bible reader's chapter-navigation treatment — current chapter dimmed under a spinner — depends on this. Account-scoped hooks (`useHighlights`) opt out via `keepPreviousData: false`, because their key carries the user scope and held-over data would cross accounts. `loading` covers three windows: the first load of a key (`isPending`), the placeholder window after a key change (`isPlaceholderData && isFetching`), and an errored read's retry while it is in flight (`isError && isFetching` — a reconnect or `refetch` recovery); without the third clause, a recovering hook would report `loading: false` with the stale `error` still set, and consumers would render the error state during the retry. A background revalidation of settled, non-errored data leaves `loading` `false`. Accepted behavioral deltas: (1) `refetch` of settled, non-errored data no longer flips `loading` — data updates in place (an errored read's retry does report `loading: true`, per the third clause); (2) a failed background revalidate surfaces `error` while cached `data` stays non-null; (3) returning to the tab no longer revalidates (`refetchOnWindowFocus: false`), so a change made elsewhere lands on the next mount, key change, or `refetch` instead of on focus; (4) default `gcTime` (5 min) bounds how long "instant revisit" holds. `useQueryKeyBase` derives the `additionalHeaders` key segment itself rather than reading `context.additionalHeadersKey`, which only `YouVersionProvider` computes: `YouVersionContext` is public, and a host that renders it directly sends its own headers on the request, so trusting the precomputed field would collapse two header sets onto one cache entry. An account with no `userId` has no cache key, so `useHighlights` does not fetch for it; the Bible reader's write gate matches that condition, because permitting writes an account can never read back loses them silently. Test seams that render `YouVersionContext.Provider` raw must also mount the package-private query-client context (`TestQueryClientProvider`, published under `@youversion/platform-react-hooks/test-utils`). TanStack structural sharing preserves the raw `highlights` reference across identical responses. The Reader also compares the displayed verse colors so metadata-only changes do not restart paint; it retains an equivalent projection in React state.
