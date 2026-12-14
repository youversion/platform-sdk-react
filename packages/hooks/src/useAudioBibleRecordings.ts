'use client';

import { useMemo } from 'react';
import { useQueries, type QueryFunctionContext } from '@tanstack/react-query';
import { getHttpStatus, parseUsfmReference, type AudioBible } from '@youversion/platform-core';
import type { AudioBibleReference, AudioBibleSelection } from './useAudioBibleClip';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { recordingKeys, selectCandidates, useAudioCatalog } from './internal/useAudioCatalog';
import { resolveRecording } from './internal/audio-bible-clip';
import type { useApiData } from './useApiData';
import { useHookOverride } from './useHookOverride';

export type AudioBibleRecording = NonNullable<ReturnType<typeof resolveRecording>> & {
  recording: AudioBible;
  /** Opaque narrator preference. Never use this as an API recording ID. */
  recordingKey: string;
};

type Options = {
  supportsHls: boolean;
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
): ReturnType<typeof useApiData<{ active: AudioBibleRecording; choices: AudioBibleRecording[] }>> {
  const override = useHookOverride('useAudioBibleRecordings');
  const reference = useMemo(() => {
    // Reader adjacency includes book introductions outside numeric USFM grammar.
    const intro = /^([A-Z0-9]{3})\.(INTRO)$/i.exec(passageId);
    return intro
      ? { book: intro[1]!, chapter: intro[2]!, verses: [] }
      : parseUsfmReference(passageId);
  }, [passageId]);
  const queryClient = useInternalQueryClient();
  const { client, catalog, catalogKey, listing } = useAudioCatalog(
    versionId,
    !override && !!reference,
    'readerAudioCatalog',
  );
  const timedOnly = !!reference?.verses.length;
  const selected = useMemo(
    () => selectCandidates(catalog.data, passageId, versionId, options.select, timedOnly),
    [catalog.data, passageId, versionId, options.select, timedOnly],
  );
  const keys = useMemo(() => recordingKeys(catalog.data ?? []), [catalog.data]);
  const results = useQueries(
    {
      queries: selected.map((recording) => ({
        queryKey: [
          ...catalogKey,
          'recording',
          listing,
          recording.id,
          reference?.book,
          reference?.chapter,
        ],
        queryFn: async (context: QueryFunctionContext) => {
          if (!reference) return null;
          try {
            return await client.getChapter(recording.id, reference.book, reference.chapter);
          } catch (error) {
            // A denial must also survive a later failed revalidation.
            if (getHttpStatus(error) === 403 && !context.signal.aborted) {
              queryClient.setQueryData(context.queryKey, null);
            }
            throw error instanceof Error ? error : new Error('Request failed');
          }
        },
      })),
    },
    queryClient,
  );
  if (override) return override({ passageId, versionId }, options);
  const choices: AudioBibleRecording[] = [];
  // A pending higher priority candidate blocks the initial choice only.
  let waiting = false;
  let retrying = false;
  let active: AudioBibleRecording | undefined;
  for (const [index, recording] of selected.entries()) {
    const result = results[index];
    // Ambiguous metadata can only identify a row inside this exact listing.
    const recordingKey = keys.get(recording.id) ?? JSON.stringify([listing, recording.id]);
    if (options.exclude?.includes(recordingKey)) continue;
    if (result?.isError && result.isFetching) retrying = true;
    if (
      (result?.isPending || (result?.isError && result.isFetching && !result.data)) &&
      (!active || recordingKey === options.preferred)
    )
      waiting = true;
    if (!reference || !result?.data) continue;
    const clip = resolveRecording(reference, result.data, options.supportsHls);
    if (!clip) continue;
    const choice = { ...clip, recording, recordingKey };
    choices.push(choice);
    if (recordingKey === options.preferred) {
      active = choice;
      waiting = false;
    } else active ??= choice;
  }
  return {
    data: active && !waiting ? { active, choices } : null,
    loading: catalog.loading || waiting || retrying,
    error: catalog.error ?? results.find((result) => result.error)?.error ?? null,
    refetch() {
      // A chapter retry should not replace a healthy listing or interrupt another narrator.
      const failed = results.filter((result) => result.isError);
      if (catalog.error || !failed.length) return catalog.refetch();
      for (const result of failed) void result.refetch();
    },
  };
}
