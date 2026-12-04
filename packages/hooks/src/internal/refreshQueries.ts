import type { QueryClient, QueryFilters } from '@tanstack/react-query';

/** Keep settled data while replacing initial reads that may predate a write. */
export function refreshQueries(
  client: QueryClient,
  filters: QueryFilters,
  restartInitialFetch = false,
): Promise<void> {
  const initialReads: QueryFilters = {
    ...filters,
    type: 'active',
    predicate: (query) =>
      (!filters.predicate || filters.predicate(query)) &&
      query.state.fetchStatus === 'fetching' &&
      query.state.data === undefined,
  };
  if (restartInitialFetch && client.getQueryCache().findAll(initialReads).length > 0) {
    return client.cancelQueries(initialReads).then(() => client.invalidateQueries(filters));
  }
  return client.invalidateQueries(filters);
}
