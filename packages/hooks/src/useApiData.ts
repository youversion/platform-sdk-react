'use client';

import { useCallback, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { refreshQueries } from './internal/refreshQueries';

export type UseApiDataOptions = {
  enabled?: boolean;
  /**
   * Controls what `data` holds while a `queryKey` change is being fetched.
   * `true` (the default) keeps data within the same provider scope on screen, with
   * `loading: true`, until the new data lands — so navigating chapters shows
   * the current chapter under a loading treatment instead of a blank state.
   *
   * Account-scoped hooks must pass `false`: their `queryKey` carries the user
   * scope, and holding data across a user switch would show one account's
   * data to another.
   */
  keepPreviousData?: boolean;
};

export type SharedReadOptions = UseApiDataOptions & {
  /** Reuse a successful read while another enabled consumer is displaying the same data. */
  reuseActiveData?: boolean;
};

type UseApiDataResult<TData> = {
  data: TData | null;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
};

/**
 * Every data hook uses this function to load data.
 * This function uses TanStack Query.
 * `YouVersionProvider` holds the TanStack Query client.
 * The return value is always `{ data, loading, error, refetch }`.
 * This function does not return TanStack Query types.
 *
 * Each part of `queryKey` must be a string, a number, or another plain value.
 * The `queryKey` has this shape: `[...useQueryKeyBase(), '<hookName>', ...params]`.
 * Hooks that load user data also add `useUserScope()` to the `queryKey`.
 *
 * When the `queryKey` changes, TanStack Query keeps only the latest request.
 * While that request is in flight, `data` still holds the previous key's data
 * (see `UseApiDataOptions.keepPreviousData`).
 * If two components use the same `queryKey`, they share one request.
 * Cached data appears immediately and refreshes on mount by default.
 * With `reuseActiveData`, the hook skips that refresh when another enabled
 * consumer has a successful result for the same key that hasn't been invalidated.
 */
export function useApiData<TData>(
  queryKey: readonly unknown[],
  fetchFn: (context: { signal: AbortSignal }, discardCachedData: () => void) => Promise<TData>,
  options: SharedReadOptions & {
    /** For consumers that commit a page once and stop observing it. */
    requireFreshData?: boolean;
    loadingDuringRefresh?: boolean;
    restartInitialFetchOnRefetch?: boolean;
    structuralSharing?: boolean;
    refetchOnReconnect?: false;
    cancelRefetch?: false;
  } = {},
): UseApiDataResult<TData> {
  const {
    enabled = true,
    keepPreviousData = true,
    restartInitialFetchOnRefetch,
    cancelRefetch = true,
  } = options;
  const queryClient = useInternalQueryClient();

  // The client goes to `useQuery` as an explicit argument, so this hook never
  // reads TanStack's own context — see `QueryClientContext` for why.
  const query = useQuery(
    {
      queryKey,
      queryFn: async (context) => {
        try {
          return await fetchFn(context, () => {
            // A failed revalidation normally retains data. Only discard it when
            // this request has established that it is no longer valid.
            if (context.signal.aborted) return;
            queryClient.setQueryData<TData | null>(queryKey, (cached) =>
              cached != null ? null : undefined,
            );
          });
        } catch (err) {
          // Consumers are promised `Error | null`; normalize non-Error throws.
          throw err instanceof Error ? err : new Error('Request failed');
        }
      },
      enabled,
      refetchOnMount: options.reuseActiveData
        ? (query) => {
            const hasReusableData = query.state.status === 'success' && !query.state.isInvalidated;
            if (!hasReusableData) return true;

            // TanStack registers this observer before deciding whether to fetch on mount.
            const enabledObservers = query.observers.filter(
              (observer) => observer.options.enabled !== false,
            );
            const hasAnotherConsumer = enabledObservers.length > 1;
            return !hasAnotherConsumer;
          }
        : true,
      ...(options.refetchOnReconnect === false && { refetchOnReconnect: false }),
      ...(options.structuralSharing === false && { structuralSharing: false }),
      placeholderData: (previous, previousQuery) =>
        keepPreviousData && previousQuery?.queryKey[0] === queryKey[0] ? previous : undefined,
    },
    queryClient,
  );

  const queryKeyRef = useRef(queryKey);
  queryKeyRef.current = queryKey;

  // This function uses `invalidateQueries`, not `query.refetch()`.
  // A refresh after a write is also an invalidation.
  // When a component remounts, invalidation still updates the cache.
  // `query.refetch()` calls an observer that is no longer active.
  const refetch = useCallback(() => {
    const filters = { queryKey: queryKeyRef.current, exact: true };
    if (restartInitialFetchOnRefetch) {
      void refreshQueries(queryClient, filters, true);
    } else {
      void queryClient.invalidateQueries(filters, { cancelRefetch });
    }
  }, [queryClient, restartInitialFetchOnRefetch, cancelRefetch]);

  // If `enabled` is false, `data` and `error` are `null`.
  // The cache can still hold a value.
  // The usual reason to disable the hook is that the data must not appear.
  // A sign-out or a switch to a new user is the cause.
  // Old account data on screen is worse than a new fetch.
  //
  // The cache entry stays.
  // Hooks that load user data put the user in the `queryKey`.
  // As a result, one user cannot see data from another user.
  // If `enabled` is true again with the same `queryKey`, the cache returns the data at once.
  //
  // `loading` is `true` while `data` is not the settled result for the
  // current `queryKey`:
  // - the first load of a key (`isPending`),
  // - a key change still showing the previous key's data (`isPlaceholderData`)
  //   while the new fetch is in flight, and
  // - a new fetch after an error (`isError` with `isFetching`), so a `refetch`
  //   from an error state shows progress instead of a frozen error.
  //   This clause covers an errored read that still holds data from an earlier
  //   success; `error` keeps the failure until the retry settles. TanStack
  //   Query resets an errored read without data to pending, which the first
  //   clause covers.
  // Background refreshes keep settled data visible. Only callers that need
  // confirmation before acting on cached data opt into a loading signal.
  //
  // If `enabled` is false, `loading` is `false`.
  // TanStack Query keeps `isPending` true.
  return {
    data:
      enabled && !(options.requireFreshData && (query.isFetching || query.isError))
        ? (query.data ?? null)
        : null,
    loading:
      enabled &&
      (query.isPending ||
        (options.requireFreshData === true && query.isFetching) ||
        (query.isPlaceholderData && query.isFetching) ||
        ((query.isError || options.loadingDuringRefresh === true) && query.isFetching)),
    error: enabled ? (query.error ?? null) : null,
    refetch,
  };
}
