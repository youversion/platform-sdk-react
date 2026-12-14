'use client';

import { onlineManager } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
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
import { useApiData, type DiscardCachedData } from './useApiData';

export type ResolvedAudioBibleClip = AudioBibleClip &
  Readonly<{
    recordingId: string;
    /** Recordings confirmed to lack playable coverage during this lookup. */
    unavailableRecordingIds?: readonly string[];
  }>;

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
  discardCachedClip: DiscardCachedData<ResolvedAudioBibleClip | null>,
  cachedClip: ResolvedAudioBibleClip | null,
): Promise<ResolvedAudioBibleClip | null> {
  let firstFailure: Error | undefined;
  let denial: Error | undefined;
  const unavailable: string[] = [];
  function markUnavailable(id: string) {
    unavailable.push(id);
    // Stop a shared player before waiting for another chapter request.
    if (id === cachedClip?.recordingId) discardCachedClip((clip) => clip.recordingId === id);
  }
  let cachedFailure: Error | undefined;
  for (const id of candidates) {
    let chapter: AudioBibleChapter | null;
    try {
      chapter = await client.getChapter(id, reference.book, reference.chapter);
    } catch (error) {
      const failure =
        error instanceof Error ? error : new Error('Audio Bible chapter request failed');
      if (getHttpStatus(failure) === 403) {
        denial ??= failure;
        markUnavailable(id);
      } else if (id === cachedClip?.recordingId) cachedFailure = failure;
      firstFailure ??= failure;
      continue;
    }
    const clip = chapter && resolveAudioBibleClip(reference, chapter, supportsHls);
    if (clip) {
      // A revalidation shared with a newly mounted card must not swap the
      // narrator another card may be playing over a transient failure.
      if (cachedFailure) throw cachedFailure;
      // React may batch the cache clear and the fallback into one render.
      return {
        ...clip,
        recordingId: id,
        ...(unavailable.length && { unavailableRecordingIds: unavailable }),
      };
    }
    markUnavailable(id);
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
  const allowedIds = new Set(
    catalog.filter((recording) => recording.has_timings).map(({ id }) => id),
  );
  const selected = select ? select({ passageId, versionId }, [...catalog]) : catalog;
  const candidates = new Set<string>();
  for (const { id } of selected) {
    if (allowedIds.has(id)) candidates.add(id);
  }
  return [...candidates];
}

function useAudioData<T>(
  key: readonly unknown[],
  fetchData: (discardCachedData: DiscardCachedData<T>, cachedData: T | null) => Promise<T>,
  options: Omit<NonNullable<Parameters<typeof useApiData<T>>[2]>, 'keepPreviousData'>,
) {
  return useApiData<T>(
    key,
    async (discardCachedData, cachedData) => {
      try {
        return await fetchData(discardCachedData, cachedData);
      } catch (error) {
        // Keep the query errored for retry, without restoring denied audio.
        if (error instanceof Error && getHttpStatus(error) === 403) discardCachedData();
        throw error;
      }
    },
    { ...options, keepPreviousData: false },
  );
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
  const catalog = useAudioData<AudioBible[]>(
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
  const [reconnect, retrySelection] = useReducer((count: number) => count + 1, 0);
  const { candidates, attempt } = useMemo(
    () => ({
      candidates: selectCandidates(catalog.data, passageId, versionId, options.select),
      attempt: reconnect,
    }),
    [catalog.data, passageId, versionId, options.select, reconnect],
  );
  const clipKey = [
    ...keyBase,
    'audioBibleClip',
    versionId,
    passageId,
    options.supportsHls,
    ...candidates,
  ];
  const clip = useAudioData<ResolvedAudioBibleClip | null>(
    clipKey,
    (discardCachedClip, cachedClip) =>
      reference
        ? findClip(
            client,
            reference,
            candidates,
            options.supportsHls,
            discardCachedClip,
            cachedClip,
          )
        : Promise.resolve(null),
    // Multiple cards may select the same clip. Join its in-flight retry.
    { enabled: enabled && candidates.length > 0, refetchOnReconnect: false, cancelRefetch: false },
  );
  const { refetch: refetchCatalog } = catalog;
  const { refetch: refetchClip } = clip;
  const clipIdentity = JSON.stringify(clipKey);
  const refresh = useRef({ key: clipIdentity, attempt, pending: false });
  useEffect(() => {
    const previous = refresh.current;
    refresh.current = { key: clipIdentity, attempt, pending: false };
    // A new selection fetches automatically. Only refresh the same key explicitly.
    const needsRefresh = previous.pending || previous.attempt !== attempt;
    if (needsRefresh && previous.key === clipIdentity && candidates.length > 0) refetchClip();
  }, [catalog.data, clipIdentity, refetchClip, attempt, candidates.length]);
  const refetch = useCallback(() => {
    refresh.current.pending = true;
    refetchCatalog();
  }, [refetchCatalog]);
  useEffect(() => {
    if (!clip.error) return;
    return onlineManager.subscribe((online) => {
      if (!online) return;
      // TanStack retries a failed catalog once for all cards. Wait for it before
      // reselecting, or reselect immediately from a healthy catalog.
      if (catalog.error) refresh.current.pending = true;
      else retrySelection();
    });
  }, [clip.error, catalog.error]);
  if (override) return override({ passageId, versionId }, options);
  return {
    data: clip.data,
    loading: catalog.loading || clip.loading,
    error: catalog.error ?? clip.error,
    refetch,
  };
}
