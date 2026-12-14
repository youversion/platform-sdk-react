'use client';

import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { parseUsfmReference, type AudioBible } from '@youversion/platform-core';
import type { AudioBibleReference, AudioBibleSelection } from './useAudioBibleClip';
import { useInternalQueryClient } from './internal/QueryClientContext';
import { selectCandidates, useAudioCatalog } from './internal/useAudioCatalog';
import { resolveRecording } from './internal/audio-bible-clip';
import type { useApiData } from './useApiData';
import { useHookOverride } from './useHookOverride';

export type AudioBibleRecording = NonNullable<ReturnType<typeof resolveRecording>> & {
  recording: AudioBible;
};

type Options = {
  supportsHls: boolean;
  select?: AudioBibleSelection;
  /** Pass the recording object from a previous result. IDs alone cannot identify a listing. */
  preferred?: AudioBible;
};

/** Playable chapter or exact-range recordings in host order, as chapters become available. */
export function useAudioBibleRecordings(
  { passageId, versionId }: AudioBibleReference,
  options: Options,
): ReturnType<typeof useApiData<{ active: AudioBibleRecording; choices: AudioBibleRecording[] }>> {
  const override = useHookOverride('useAudioBibleRecordings');
  const reference = parseUsfmReference(passageId);
  const queryClient = useInternalQueryClient();
  const { client, catalog, catalogKey, listing } = useAudioCatalog(
    versionId,
    !override && !!reference,
  );
  const timedOnly = !!reference?.verses.length;
  const selected = useMemo(() => {
    const rows = catalog.data;
    if (!rows) return [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    return selectCandidates(rows, passageId, versionId, options.select, timedOnly).flatMap(
      (id) => byId.get(id) ?? [],
    );
  }, [catalog.data, passageId, versionId, options.select, timedOnly]);
  const results = useQueries(
    {
      queries: selected.map((recording) => ({
        queryKey: [
          ...catalogKey,
          'recording',
          listing,
          recording.id,
          passageId,
          options.supportsHls,
        ],
        queryFn: async () => {
          if (!reference) return null;
          const chapter = await client.getChapter(recording.id, reference.book, reference.chapter);
          return chapter && resolveRecording(reference, chapter, options.supportsHls);
        },
      })),
    },
    queryClient,
  );
  if (override) return override({ passageId, versionId }, options);
  const choices: AudioBibleRecording[] = [];
  // A pending higher priority candidate blocks the initial choice only.
  let waiting = false;
  let active: AudioBibleRecording | undefined;
  for (const [index, recording] of selected.entries()) {
    const result = results[index];
    if (result?.isPending && (!active || recording === options.preferred)) waiting = true;
    if (!result?.data || result.isError) continue;
    const choice = { ...result.data, recording };
    choices.push(choice);
    if (recording === options.preferred) {
      active = choice;
      waiting = false;
    } else active ??= choice;
  }
  return {
    data: active && !waiting ? { active, choices } : null,
    loading: catalog.loading || waiting,
    error: catalog.error ?? results.find((result) => result.error)?.error ?? null,
    refetch: catalog.refetch,
  };
}
