'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  AudioBiblesClient,
  getHttpStatus,
  getVersion,
  getVersionFilterSnapshot,
  isVersionIdDecidablyUnusable,
  parseUsfmReference,
  throwUnusableBibleVersion,
  type AudioBible,
  type AudioBibleChapter,
  type UsfmReference,
} from '@youversion/platform-core';
import { resolveAudioBibleClip, type AudioBibleClip } from './internal/audio-bible-clip';
import { useApiClient } from './internal/useApiClient';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useHookOverride } from './useHookOverride';
import { useApiData } from './useApiData';

export type ResolvedAudioBibleClip = AudioBibleClip & Readonly<{ recordingId: string }>;

export type AudioBibleReference = Readonly<{ passageId: string; versionId: number }>;

/** Return a subset of the catalog in playback preference order. The catalog is in server order. */
export type AudioBibleSelection = (
  reference: AudioBibleReference,
  recordings: readonly AudioBible[],
) => readonly AudioBible[];

async function loadCatalog(client: AudioBiblesClient, versionId: number): Promise<AudioBible[]> {
  const recordings: AudioBible[] = [];
  const seen = new Set<string>();
  let token: string | null = null;
  do {
    const page = await client.getAudioBibles({ bible_id: versionId, page_token: token });
    recordings.push(...page.data);
    token = page.next_page_token ?? null;
    if (token && seen.has(token)) throw new Error('Repeated Audio Bible catalog page token');
    if (token) seen.add(token);
  } while (token);
  return recordings;
}

async function findClip(
  client: AudioBiblesClient,
  reference: UsfmReference,
  candidates: readonly string[],
  supportsHls: boolean,
): Promise<ResolvedAudioBibleClip | null> {
  let firstFailure: Error | undefined;
  let denial: Error | undefined;
  for (const id of candidates) {
    let chapter: AudioBibleChapter | null;
    try {
      chapter = await client.getChapter(id, reference.book, reference.chapter);
    } catch (error) {
      if (error instanceof Error && getHttpStatus(error) === 403) denial ??= error;
      firstFailure ??=
        error instanceof Error ? error : new Error('Audio Bible chapter request failed');
      continue;
    }
    if (!chapter) continue;
    const clip = resolveAudioBibleClip(reference, chapter, supportsHls);
    if (clip) return { ...clip, recordingId: id };
  }
  // A transport failure must not hide a denial and leave a cached clip playable.
  if (denial) throw denial;
  if (firstFailure) throw firstFailure;
  return null;
}

function selectCandidates(
  catalog: readonly AudioBible[] | null,
  passageId: string,
  versionId: number,
  select: AudioBibleSelection | undefined,
): string[] {
  if (!catalog) return [];
  const allowedIds = new Set(catalog.map(({ id }) => id));
  const selected = select ? select({ passageId, versionId }, catalog) : catalog;
  const candidates = new Set<string>();
  for (const { id } of selected) {
    if (allowedIds.has(id)) candidates.add(id);
  }
  return [...candidates];
}

function useAudioData<T>(
  key: readonly unknown[],
  fetchData: () => Promise<T>,
  options: { enabled: boolean; structuralSharing?: false },
) {
  const { data, error, loading, refetch } = useApiData(
    key,
    async () => {
      try {
        return await fetchData();
      } catch (error) {
        // A 403 replaces cached audio so a later network failure cannot restore it.
        // Transport errors stay query failures for automatic reconnect recovery.
        if (error instanceof Error && getHttpStatus(error) === 403) return error;
        throw error;
      }
    },
    { ...options, keepPreviousData: false },
  );
  if (data instanceof Error) return { data: null, error: error ?? data, loading, refetch };
  return { data, error, loading, refetch };
}

export type UseAudioBibleClipOptions = {
  /** Disable lookups and clear the visible result when false. */
  enabled: boolean;
  /** Whether the playback environment supports HLS in addition to MP3. */
  supportsHls: boolean;
  /** Filter and order recordings before checking their chapter timings. */
  select?: AudioBibleSelection;
};

export type UseAudioBibleClipResult = ReturnType<typeof useApiData<ResolvedAudioBibleClip | null>>;

/** Resolves a playable clip for a verse or verse range using the app's Audio Bible catalog. */
export function useAudioBibleClip(
  { passageId, versionId }: AudioBibleReference,
  options: UseAudioBibleClipOptions,
): UseAudioBibleClipResult {
  const override = useHookOverride('useAudioBibleClip');
  const apiClient = useApiClient();
  const client = useMemo(() => new AudioBiblesClient(apiClient), [apiClient]);
  const keyBase = useQueryKeyBase();
  const reference = parseUsfmReference(passageId);
  const enabled = !override && options.enabled && !!reference?.verses.length;
  const catalog = useAudioData(
    [...keyBase, 'audioBibleCatalog', versionId],
    async () => {
      if (isVersionIdDecidablyUnusable(versionId)) throwUnusableBibleVersion();
      if (getVersionFilterSnapshot().permittedLanguageTags !== undefined) {
        await getVersion(apiClient, versionId);
      }
      return loadCatalog(client, versionId);
    },
    // Re-run host selection on refresh even when the catalog contents are identical.
    { enabled, structuralSharing: false },
  );
  const candidates = useMemo(
    () => selectCandidates(catalog.data, passageId, versionId, options.select),
    [catalog.data, passageId, versionId, options.select],
  );
  const clipKey = [
    ...keyBase,
    'audioBibleClip',
    versionId,
    passageId,
    options.supportsHls,
    ...candidates,
  ];
  const clip = useAudioData(
    clipKey,
    () =>
      reference
        ? findClip(client, reference, candidates, options.supportsHls)
        : Promise.resolve(null),
    { enabled: enabled && candidates.length > 0 },
  );
  const { refetch: refetchCatalog } = catalog;
  const { refetch: refetchClip } = clip;
  const clipIdentity = JSON.stringify(clipKey);
  const refresh = useRef({ key: clipIdentity, pending: false });
  useEffect(() => {
    const previous = refresh.current;
    refresh.current = { key: clipIdentity, pending: false };
    // A new selection fetches automatically. Only refresh the same key explicitly.
    if (previous.pending && previous.key === clipIdentity && catalog.data) refetchClip();
  }, [catalog.data, clipIdentity, refetchClip]);
  const refetch = useCallback(() => {
    refresh.current.pending = true;
    refetchCatalog();
  }, [refetchCatalog]);
  if (override) return override({ passageId, versionId }, options);
  return {
    data: clip.data,
    loading: catalog.loading || clip.loading,
    error: catalog.error ?? clip.error,
    refetch,
  };
}
