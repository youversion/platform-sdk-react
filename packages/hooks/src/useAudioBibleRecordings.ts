'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useQueries,
  type QueryFunctionContext,
  type QueryObserverResult,
} from '@tanstack/react-query';
import {
  getHttpStatus,
  parseUsfmReferenceWithIntro,
  type AudioBibleChapter,
} from '@youversion/platform-core';
import type { AudioBibleReference, AudioBibleSelection } from './audio-bible-selection';
import { useInternalQueryClient } from './internal/QueryClientContext';
import {
  type AudioCatalogEntry,
  selectRecordingCandidates,
  useAudioCatalog,
} from './internal/useAudioCatalog';
import { resolveRecordingClip, type RecordingClip } from './internal/audio-bible-clip';
import { useHookOverride } from './useHookOverride';
import type { UseQueryResult } from './useQueryResult';

export type AudioBibleRecording = RecordingClip & AudioCatalogEntry;

export type UseAudioBibleRecordingsOptions = {
  supportsHls: boolean;
  /** Load all candidates in parallel by default. Set false to stop at the first playable recording. */
  loadAllRecordings?: boolean;
  /** Keep this function stable across renders to avoid reselecting narrators during playback. */
  select?: AudioBibleSelection;
  /** Pass recordingKey from a previous result to retain an eligible narrator. */
  preferredRecordingKey?: string;
  /** Keys of recordings that failed native playback for this reference and listing. */
  excludedRecordingKeys?: readonly string[];
};

export type UseAudioBibleRecordingsResult = UseQueryResult<{
  activeRecording: AudioBibleRecording;
  availableRecordings: AudioBibleRecording[];
}>;

function orderRecordingCandidates(
  candidates: readonly AudioCatalogEntry[],
  {
    loadAllRecordings,
    excludedRecordingKeys,
    preferredRecordingKey,
  }: Pick<
    UseAudioBibleRecordingsOptions,
    'loadAllRecordings' | 'excludedRecordingKeys' | 'preferredRecordingKey'
  >,
): readonly AudioCatalogEntry[] {
  const included = excludedRecordingKeys?.length
    ? candidates.filter(({ recordingKey }) => !excludedRecordingKeys.includes(recordingKey))
    : candidates;
  if (loadAllRecordings !== false || !preferredRecordingKey) return included;
  const preferred = included.find(({ recordingKey }) => recordingKey === preferredRecordingKey);
  return preferred
    ? [preferred, ...included.filter((candidate) => candidate !== preferred)]
    : included;
}

/**
 * Playable chapter or exact-range recordings in host order, as chapters become available.
 * Refetch retries failed reads. Without errors it refreshes the listing and rechecks
 * chapter coverage if none of the selected recordings could play.
 */
export function useAudioBibleRecordings(
  { passageId, versionId }: AudioBibleReference,
  options: UseAudioBibleRecordingsOptions,
): UseAudioBibleRecordingsResult {
  const override = useHookOverride('useAudioBibleRecordings');
  const reference = useMemo(() => parseUsfmReferenceWithIntro(passageId), [passageId]);
  const queryClient = useInternalQueryClient();
  const { client, catalog, catalogKey } = useAudioCatalog(versionId, {
    enabled: !override && !!reference,
    shareCatalog: false,
  });
  const requiresTimings = !!reference?.verses.length;
  const {
    supportsHls,
    excludedRecordingKeys,
    preferredRecordingKey,
    loadAllRecordings = true,
  } = options;
  const candidates = useMemo(
    () =>
      selectRecordingCandidates(
        catalog.data,
        { passageId, versionId },
        options.select,
        requiresTimings,
      ),
    [catalog.data, passageId, versionId, options.select, requiresTimings],
  );
  const orderedCandidates = useMemo(
    () =>
      orderRecordingCandidates(candidates, {
        loadAllRecordings,
        excludedRecordingKeys,
        preferredRecordingKey,
      }),
    [loadAllRecordings, candidates, excludedRecordingKeys, preferredRecordingKey],
  );
  const [queryLimit, setQueryLimit] = useState(1);
  // A slower narrator settling shouldn't reparse chapters already resolved for this passage.
  const resolveClipForChapter = useMemo(() => {
    const clipCache = new WeakMap<AudioBibleChapter, RecordingClip | null>();
    return (chapter: AudioBibleChapter) => {
      if (!reference) return null;
      const cached = clipCache.get(chapter);
      if (cached !== undefined) return cached;
      const clip = resolveRecordingClip(reference, chapter, supportsHls);
      clipCache.set(chapter, clip);
      return clip;
    };
  }, [reference, supportsHls]);
  // Remember only the last choice. A retry can reuse it only if the current results still supply a clip.
  const [lastChoice, setLastChoice] = useState<{
    passageId: string;
    versionId: number;
    preferredRecordingKey: string | undefined;
    recordingKey: string;
  }>();
  const fallbackKey =
    lastChoice?.passageId === passageId &&
    lastChoice.versionId === versionId &&
    lastChoice.preferredRecordingKey === preferredRecordingKey
      ? lastChoice.recordingKey
      : undefined;
  const combineRecordingResults = useCallback(
    (results: QueryObserverResult<AudioBibleChapter | null>[]) => {
      const availableRecordings: AudioBibleRecording[] = [];
      let retryingPriority = false;
      let awaitingPriorityRecording = false;
      let isRetrying = false;
      let activeRecording: AudioBibleRecording | undefined;
      let fallbackRecording: AudioBibleRecording | undefined;
      let checkedCandidateCount = 0;
      for (const [index, { recording, recordingKey }] of orderedCandidates.entries()) {
        // During a retry keep scanning until the previous choice has been checked.
        if (
          !loadAllRecordings &&
          (awaitingPriorityRecording || (retryingPriority ? fallbackRecording : activeRecording))
        )
          break;
        checkedCandidateCount++;
        const result = results[index];
        // A retry without cached data returns to pending until it settles.
        if (result?.isFetching && (result.isError || (result.isPending && result.isFetched)))
          isRetrying = true;
        const clip = result?.data && resolveClipForChapter(result.data);
        if (
          (result?.isPending || (result?.isFetching && !clip)) &&
          (!activeRecording || recordingKey === preferredRecordingKey)
        ) {
          if (result.isFetched && fallbackKey) retryingPriority = true;
          else awaitingPriorityRecording = true;
        }
        if (!clip) continue;
        const choice = { ...clip, recording, recordingKey };
        availableRecordings.push(choice);
        if (recordingKey === fallbackKey) fallbackRecording = choice;
        if (recordingKey === preferredRecordingKey) {
          activeRecording = choice;
          awaitingPriorityRecording = false;
          retryingPriority = false;
        } else activeRecording ??= choice;
      }
      // A preferred recording can appear anywhere in the host's order.
      if (retryingPriority) activeRecording = fallbackRecording;
      const evaluatedResults = loadAllRecordings
        ? results
        : results.slice(0, checkedCandidateCount);
      const failures = evaluatedResults.filter((result) => result.isError);
      // One denied recording must not hide another narrator's retryable failure.
      const failure = failures.find(({ error }) => getHttpStatus(error) !== 403) ?? failures[0];
      // A 404 or a timing gap is a successful read. Recheck it on an explicit refresh
      // when there is no playable choice, even if the catalog returns the same IDs.
      const chaptersToRefresh =
        !failure && !activeRecording && !awaitingPriorityRecording ? evaluatedResults : failures;
      return {
        checkedCandidateCount,
        data:
          activeRecording && !awaitingPriorityRecording
            ? { activeRecording, availableRecordings }
            : null,
        loading: awaitingPriorityRecording || retryingPriority || isRetrying,
        error: failure?.error ?? null,
        chapterRefetchers: chaptersToRefresh.map((result) => result.refetch),
      };
    },
    [
      orderedCandidates,
      preferredRecordingKey,
      resolveClipForChapter,
      loadAllRecordings,
      fallbackKey,
    ],
  );
  const requestedTokensByKey = useRef(new Map<string, string>());
  const chapterKey = useCallback(
    (recordingKey: string) =>
      [...catalogKey, 'recording', recordingKey, reference?.book, reference?.chapter] as const,
    [catalogKey, reference],
  );
  const recordingQueries = useMemo(
    () =>
      orderedCandidates.map(({ recordingKey }, index) => ({
        enabled: loadAllRecordings || index < queryLimit,
        queryKey: chapterKey(recordingKey),
        queryFn: async (context: QueryFunctionContext) => {
          if (!reference) return null;
          // A version revisit can expose cached rows before catalog revalidation finishes.
          const catalogQuery = queryClient
            .getQueryCache()
            .find<AudioCatalogEntry[]>({ queryKey: catalogKey, exact: true });
          const { signal } = context;
          if (catalogQuery?.state.fetchStatus === 'fetching') {
            requestedTokensByKey.current.delete(recordingKey);
            await catalogQuery.promise;
          }
          const catalogEntry = catalogQuery?.state.data?.find(
            (candidate) => candidate.recordingKey === recordingKey,
          );
          if (!catalogEntry || signal.aborted) return null;
          const recordingToken = catalogEntry.recording.id;
          requestedTokensByKey.current.set(recordingKey, recordingToken);
          try {
            return await client.getChapter(recordingToken, reference.book, reference.chapter);
          } catch (error) {
            // A denial must also survive a later failed revalidation.
            if (getHttpStatus(error) === 403 && !signal.aborted) {
              queryClient.setQueryData(context.queryKey, null);
            }
            throw error instanceof Error ? error : new Error('Request failed');
          }
        },
      })),
    [
      orderedCandidates,
      loadAllRecordings,
      queryLimit,
      chapterKey,
      catalogKey,
      reference,
      queryClient,
      client,
    ],
  );
  const recordingResult = useQueries(
    { queries: recordingQueries, combine: combineRecordingResults },
    queryClient,
  );
  const activeKey = recordingResult.data?.activeRecording.recordingKey;
  if (activeKey && activeKey !== fallbackKey)
    setLastChoice({ passageId, versionId, preferredRecordingKey, recordingKey: activeKey });
  else if (!activeKey && lastChoice) setLastChoice(undefined);
  // Disabled queries are pending. Enable the next one only after earlier candidates miss.
  if (
    !loadAllRecordings &&
    recordingResult.checkedCandidateCount &&
    queryLimit !== recordingResult.checkedCandidateCount
  )
    setQueryLimit(recordingResult.checkedCandidateCount);
  useEffect(() => {
    // Refresh only reads issued with a retired token, including pending reads.
    const tokens = requestedTokensByKey.current;
    const candidateKeys = new Set(orderedCandidates.map(({ recordingKey }) => recordingKey));
    for (const key of tokens.keys()) {
      if (!candidateKeys.has(key)) tokens.delete(key);
    }
    for (const { recording, recordingKey } of orderedCandidates) {
      const recordingToken = tokens.get(recordingKey);
      if (recordingToken === undefined || recordingToken === recording.id) continue;
      tokens.delete(recordingKey);
      const filters = { queryKey: chapterKey(recordingKey), exact: true };
      void queryClient.cancelQueries(filters);
      void queryClient.invalidateQueries(filters);
    }
  }, [queryClient, chapterKey, orderedCandidates]);
  if (override) return override({ passageId, versionId }, options);
  return {
    data: recordingResult.data,
    loading: catalog.loading || recordingResult.loading,
    error: catalog.error ?? recordingResult.error,
    refetch() {
      // A chapter retry should not replace a healthy listing or interrupt another narrator.
      // Start catalog recovery first. Dependent reads await that request before using its IDs.
      const shouldRefreshCatalog = Boolean(catalog.error) || !recordingResult.error;
      if (shouldRefreshCatalog) catalog.refetch();
      for (const retry of recordingResult.chapterRefetchers) void retry();
    },
  };
}
