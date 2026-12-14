'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useQueries,
  type QueryFunctionContext,
  type QueryObserverResult,
} from '@tanstack/react-query';
import {
  getHttpStatus,
  parseChapterReference,
  type AudioBibleChapter,
} from '@youversion/platform-core';
import type { AudioBibleReference, AudioBibleSelection } from './useAudioBibleClip';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { type CatalogEntry, selectCandidates, useAudioCatalog } from './internal/useAudioCatalog';
import { resolveRecording } from './internal/audio-bible-clip';
import { useHookOverride } from './useHookOverride';
import type { UseQueryResult } from './useQueryResult';

export type AudioBibleRecording = NonNullable<ReturnType<typeof resolveRecording>> & CatalogEntry;

type Options = {
  supportsHls: boolean;
  /** Load all candidates in parallel by default. Set false to stop at the first playable recording. */
  loadAllRecordings?: boolean;
  select?: AudioBibleSelection;
  /** Pass recordingKey from a previous result to retain an eligible narrator. */
  preferred?: string;
  /** Recordings that failed native playback for this reference and listing. */
  exclude?: readonly string[];
};

/** Playable chapter or exact-range recordings in host order, as chapters become available. */
export function useAudioBibleRecordings(
  { passageId, versionId }: AudioBibleReference,
  options: Options,
): UseQueryResult<{ active: AudioBibleRecording; choices: AudioBibleRecording[] }> {
  const override = useHookOverride('useAudioBibleRecordings');
  const reference = useMemo(() => parseChapterReference(passageId), [passageId]);
  const queryClient = useInternalQueryClient();
  const { client, catalog, catalogKey } = useAudioCatalog(
    versionId,
    !override && !!reference,
    'readerAudioCatalog',
  );
  const timedOnly = !!reference?.verses.length;
  const { supportsHls, exclude, preferred, loadAllRecordings = true } = options;
  const candidates = useMemo(
    () => selectCandidates(catalog.data, passageId, versionId, options.select, timedOnly),
    [catalog.data, passageId, versionId, options.select, timedOnly],
  );
  const selected = useMemo(() => {
    const available = exclude?.length
      ? candidates.filter(({ recordingKey }) => !exclude.includes(recordingKey))
      : candidates;
    if (loadAllRecordings || !preferred) return available;
    const first = available.find(({ recordingKey }) => recordingKey === preferred);
    return first ? [first, ...available.filter((row) => row !== first)] : available;
  }, [loadAllRecordings, candidates, exclude, preferred]);
  const [limit, setLimit] = useState(1);
  // A slower narrator settling shouldn't reparse chapters already resolved for this passage.
  const resolve = useMemo(() => {
    const cache = new WeakMap<AudioBibleChapter, ReturnType<typeof resolveRecording>>();
    return (chapter: AudioBibleChapter) => {
      if (!reference) return null;
      const cached = cache.get(chapter);
      if (cached !== undefined) return cached;
      const clip = resolveRecording(reference, chapter, supportsHls);
      cache.set(chapter, clip);
      return clip;
    };
  }, [reference, supportsHls]);
  const combine = useCallback(
    (results: QueryObserverResult<AudioBibleChapter | null>[]) => {
      const choices: AudioBibleRecording[] = [];
      // A pending higher priority candidate blocks the initial choice only.
      let waiting = false;
      let retrying = false;
      let active: AudioBibleRecording | undefined;
      let checked = 0;
      for (const [index, { recording, recordingKey }] of selected.entries()) {
        if (!loadAllRecordings && (waiting || active)) break;
        checked++;
        const result = results[index];
        if (result?.isError && result.isFetching) retrying = true;
        if (
          (result?.isPending || (result?.isError && result.isFetching && !result.data)) &&
          (!active || recordingKey === preferred)
        )
          waiting = true;
        if (!result?.data) continue;
        const clip = resolve(result.data);
        if (!clip) continue;
        const choice = { ...clip, recording, recordingKey };
        choices.push(choice);
        if (recordingKey === preferred) {
          active = choice;
          waiting = false;
        } else active ??= choice;
      }
      const observed = loadAllRecordings ? results : results.slice(0, checked);
      return {
        checked,
        data: active && !waiting ? { active, choices } : null,
        loading: waiting || retrying,
        error: observed.find((result) => result.error)?.error ?? null,
        failed: observed.filter((result) => result.isError).map((result) => result.refetch),
      };
    },
    [selected, preferred, resolve, loadAllRecordings],
  );
  const requestedTokens = useRef(new Map<string, string>());
  const queries = useMemo(
    () =>
      selected.map(({ recordingKey }, index) => ({
        enabled: loadAllRecordings || index < limit,
        queryKey: [...catalogKey, 'recording', recordingKey, reference?.book, reference?.chapter],
        queryFn: async (context: QueryFunctionContext) => {
          if (!reference) return null;
          // A version revisit can expose cached rows before catalog revalidation finishes.
          const current = queryClient
            .getQueryCache()
            .find<CatalogEntry[]>({ queryKey: catalogKey, exact: true });
          const { signal } = context;
          if (current?.state.fetchStatus === 'fetching') {
            requestedTokens.current.delete(recordingKey);
            await current.promise;
          }
          const entry = current?.state.data?.find((row) => row.recordingKey === recordingKey);
          if (!entry || signal.aborted) return null;
          const token = entry.recording.id;
          requestedTokens.current.set(recordingKey, token);
          try {
            return await client.getChapter(token, reference.book, reference.chapter);
          } catch (error) {
            // A denial must also survive a later failed revalidation.
            if (getHttpStatus(error) === 403 && !signal.aborted) {
              queryClient.setQueryData(context.queryKey, null);
            }
            throw error instanceof Error ? error : new Error('Request failed');
          }
        },
      })),
    [selected, loadAllRecordings, limit, catalogKey, reference, queryClient, client],
  );
  const recordings = useQueries({ queries, combine }, queryClient);
  // Disabled queries are pending. Enable the next one only after earlier candidates miss.
  if (!loadAllRecordings && recordings.checked && limit !== recordings.checked)
    setLimit(recordings.checked);
  useEffect(() => {
    // Refresh only reads issued with a retired token, including pending reads.
    const tokens = requestedTokens.current;
    const active = new Set(selected.map(({ recordingKey }) => recordingKey));
    for (const key of tokens.keys()) {
      if (!active.has(key)) tokens.delete(key);
    }
    for (const [index, { recording, recordingKey }] of selected.entries()) {
      const token = tokens.get(recordingKey);
      if (token === undefined || token === recording.id) continue;
      tokens.delete(recordingKey);
      const filters = { queryKey: queries[index]!.queryKey, exact: true };
      void queryClient.cancelQueries(filters);
      void queryClient.invalidateQueries(filters);
    }
  }, [queryClient, queries, selected]);
  if (override) return override({ passageId, versionId }, options);
  return {
    data: recordings.data,
    loading: catalog.loading || recordings.loading,
    error: catalog.error ?? recordings.error,
    refetch() {
      // A chapter retry should not replace a healthy listing or interrupt another narrator.
      if (catalog.error || !recordings.failed.length) return catalog.refetch();
      for (const retry of recordings.failed) void retry();
    },
  };
}
