import type { ReactNode, SyntheticEvent } from 'react';
import { useQuery, type QueryKey, type UseQueryOptions } from '@tanstack/react-query';
import { getHttpStatus } from '@youversion/platform-react-ui';
import { ErrorState } from '@/components/empty-state';
import { cn } from '@/lib/utils';

export type Load<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; notFound: boolean };

/**
 * Loads a query through the app's TanStack Query cache, as a `Load` for `LoadState`. Returning
 * to a query that already loaded shows its data at once, without a request. Build the options
 * with `queryOptions` when another screen reads the same data from the cache.
 */
export function useLoad<T, Key extends QueryKey>(options: UseQueryOptions<T, Error, T, Key>) {
  const query = useQuery(options);
  const value: Load<T> =
    query.status === 'success'
      ? { status: 'ready', data: query.data }
      : query.status === 'error' && query.fetchStatus === 'idle'
        ? { status: 'error', notFound: getHttpStatus(query.error) === 404 }
        : { status: 'loading' };
  const { refetch } = query;
  return [value, () => void refetch()] as const;
}

export function LoadState<T>({
  state,
  retry,
  label,
  subject,
  offlineHint,
  notFound,
  skeleton,
  children,
}: {
  state: Load<T>;
  retry: () => void;
  label: string;
  /** What failed to load, as in "Couldn't load {subject}". */
  subject: string;
  /** What reconnecting allows, as in "Reconnect to the internet to {offlineHint}." */
  offlineHint: string;
  /** Shown instead of the error when the API answers 404. */
  notFound?: ReactNode;
  /** Placeholder shaped like the content, shown while it loads. */
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (state.status === 'loading') {
    return (
      <div role="status" aria-label={label} className="skeleton-in flex flex-col [gap:inherit]">
        {skeleton ?? (
          <>
            <Bone className="h-8 w-2/3" />
            <Bone className="h-4 w-full" />
            <Bone className="h-4 w-5/6" />
          </>
        )}
      </div>
    );
  }
  if (state.status === 'error') {
    if (state.notFound && notFound) return notFound;
    return <ErrorState subject={subject} offlineHint={offlineHint} retry={retry} />;
  }
  // The loaded content replaces the placeholder in place and fades in; nothing slides.
  return <div className="load-in flex flex-col [gap:inherit]">{children(state.data)}</div>;
}

/** A gray placeholder block. Size and shape it with `className`. */
export function Bone({ className = '' }: { className?: string }) {
  return <div className={cn('rounded-xl bg-muted motion-safe:animate-pulse', className)} />;
}

/**
 * Props that keep an image transparent until it has loaded, then fade it in (`.reveal-image`
 * in index.css), so pictures don't pop in row by row over their placeholders.
 */
export const revealImage = {
  ref: (image: HTMLImageElement | null) => {
    if (image?.complete) image.dataset.loaded = '';
  },
  onLoad: (event: SyntheticEvent<HTMLImageElement>) => {
    event.currentTarget.dataset.loaded = '';
  },
  onError: (event: SyntheticEvent<HTMLImageElement>) => {
    event.currentTarget.dataset.loaded = '';
  },
};
