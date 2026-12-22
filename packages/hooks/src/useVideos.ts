'use client';

import {
  VideosClient,
  type ContentLibraryVideo,
  type GetVideosOptions,
} from '@youversion/platform-core';
import { useApiClient } from './internal/useApiClient';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useApiData, type UseApiDataOptions } from './useApiData';
import { useHookOverride } from './useHookOverride';
import type { UseNamedQueryResult } from './useQueryResult';

export type UseVideosOptions = Omit<GetVideosOptions, 'pageToken'>;
export type UseVideosResult = UseNamedQueryResult<'videos', ContentLibraryVideo[]>;

/** Loads all matching licensed videos. `pageSize` controls each request, not the result count. */
export function useVideos(
  options: UseVideosOptions = {},
  apiOptions?: Pick<UseApiDataOptions, 'enabled'>,
): UseVideosResult {
  const override = useHookOverride('useVideos');
  const apiClient = useApiClient();
  const keyBase = useQueryKeyBase();
  const { data, loading, error, refetch } = useApiData(
    [...keyBase, 'videos', options],
    async ({ signal }) => {
      const client = new VideosClient(apiClient);
      const videos: ContentLibraryVideo[] = [];
      const visited = new Set<string>();
      let pageToken: string | null = null;
      do {
        const page = await client.getVideos({ ...options, pageToken });
        signal.throwIfAborted();
        videos.push(...page.data);
        pageToken = page.next_page_token;
        if (pageToken !== null) {
          if (visited.has(pageToken)) throw new Error('Repeated video page token');
          visited.add(pageToken);
        }
      } while (pageToken !== null);
      return videos;
    },
    { enabled: !override && apiOptions?.enabled !== false, keepPreviousData: false },
  );

  if (override) return override(options, apiOptions);
  return { videos: data, loading, error, refetch };
}
