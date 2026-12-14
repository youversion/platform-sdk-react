'use client';

import { onlineManager, useIsFetching } from '@tanstack/react-query';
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
import { useInternalQueryClient } from './internal/QueryClientContext';
import { useApiClient } from './internal/useApiClient';
import { useQueryKeyBase } from './internal/useQueryKeyBase';
import { useHookOverride } from './useHookOverride';
import { useApiData } from './useApiData';

export type ResolvedAudioBibleClip = AudioBibleClip &
  Readonly<{
    recordingId: string;
    /** Matches the same narrator across equivalent listings for this passage. */
    recordingKey?: string;
    /** Opaque playback scope for detecting a change in eligible recordings. */
    selectionKey?: string;
    /** Aborts when a later lookup confirms this recording is no longer playable. */
    withdrawal?: AbortSignal;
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

type CachedClip = { clip: ResolvedAudioBibleClip; index: number };

// Observers share one query. Track which listing its last request actually
// used so a second card cannot cancel a refresh that already has fresh IDs.
type ClipRequest = {
  tokens: string;
  keys: readonly string[];
  index: number;
  denied: Set<string>;
  // A player can retain a previous winner across refreshes. Keep its signal
  // until withdrawal, scoped to this query and bounded by its candidate list.
  recordings: Map<string, AbortController>;
};
const requests = new WeakMap<object, ClipRequest>();
// Carry denials only into the replacement read. A later refresh may regain access.
const restarts = new WeakMap<object, Set<string>>();

function withdraw(request: ClipRequest, key: string) {
  const recording = request.recordings.get(key);
  request.recordings.delete(key);
  recording?.abort();
}

async function findClip(
  client: AudioBiblesClient,
  reference: UsfmReference,
  candidates: readonly string[],
  supportsHls: boolean,
  cached: CachedClip | null,
  discard: () => void,
  shareWithdrawal: (denied: string, scope: 'chapter' | 'passage') => void,
  request: ClipRequest,
  isActive: () => boolean,
): Promise<CachedClip | null> {
  let firstFailure: Error | undefined;
  let denial: Error | undefined;
  function markUnavailable(index: number, key: string) {
    withdraw(request, key);
    if (index === cached?.index) discard();
  }
  let cachedFailure: { key: string; error: Error } | undefined;
  for (const [index, id] of candidates.entries()) {
    const key = request.keys[index] ?? 'id:' + id;
    if (request.denied.has(key)) {
      markUnavailable(index, key);
      continue;
    }
    request.index = index;
    let chapter: AudioBibleChapter | null;
    try {
      chapter = await client.getChapter(id, reference.book, reference.chapter);
    } catch (error) {
      if (!isActive()) return null;
      const failure =
        error instanceof Error ? error : new Error('Audio Bible chapter request failed');
      if (getHttpStatus(failure) === 403) {
        denial ??= failure;
        request.denied.add(key);
        markUnavailable(index, key);
        shareWithdrawal(key, 'chapter');
      } else if (index === cached?.index) cachedFailure = { key, error: failure };
      firstFailure ??= failure;
      continue;
    }
    if (!isActive()) return null;
    const clip = chapter && resolveAudioBibleClip(reference, chapter, supportsHls);
    if (clip) {
      // A revalidation shared with a newly mounted card must not swap the
      // narrator another card may be playing over a transient failure.
      if (cachedFailure && !request.denied.has(cachedFailure.key)) throw cachedFailure.error;
      const recording = request.recordings.get(key) ?? new AbortController();
      request.recordings.set(key, recording);
      return {
        index,
        clip: {
          ...clip,
          recordingId: id,
          recordingKey: key,
          withdrawal: recording.signal,
          selectionKey: JSON.stringify(request.keys),
        },
      };
    }
    markUnavailable(index, key);
    shareWithdrawal(key, chapter === null ? 'chapter' : 'passage');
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
  const selected = select
    ? select(
        { passageId, versionId },
        catalog.map((recording) => ({ ...recording, bible_ids: [...recording.bible_ids] })),
      )
    : catalog;
  const candidates = new Set<string>();
  for (const { id } of selected) {
    if (allowedIds.has(id)) candidates.add(id);
  }
  return [...candidates];
}

// Catalog IDs are request tokens. Only equate unambiguous listings while
// refreshing the same scoped passage. Always fetch with the latest token.
function eligibleRecordings(
  catalog: readonly AudioBible[],
  selected: readonly string[],
  exclude: UseAudioBibleClipOptions['exclude'],
) {
  const byId = new Map<string, string>();
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const { id, ...metadata } of catalog) {
    const key = JSON.stringify(metadata);
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
    byId.set(id, key);
  }
  const candidates: string[] = [];
  const keys: string[] = [];
  for (const id of selected) {
    const identity = byId.get(id);
    const key = !identity || ambiguous.has(identity) ? 'id:' + id : identity;
    if (exclude?.some((item) => item.recordingId === id || item.recordingKey === key)) continue;
    candidates.push(id);
    keys.push(key);
  }
  return { candidates, keys };
}

export type UseAudioBibleClipOptions = {
  /** Disable lookups and clear the visible result when false. */
  enabled: boolean;
  /** Whether the playback environment supports HLS in addition to MP3. */
  supportsHls: boolean;
  /** Filter and order recordings before checking their chapter timings. */
  select?: AudioBibleSelection;
  /** Skip failed media across equivalent catalog listings. */
  exclude?: readonly Pick<ResolvedAudioBibleClip, 'recordingId' | 'recordingKey'>[];
  /** Keep this session visible while the same selection rechecks its fallback. */
  activeClip?: ResolvedAudioBibleClip | null;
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
  const queryClient = useInternalQueryClient();
  const catalogKey = [...keyBase, 'audioBibleCatalog', versionId];
  const catalog = useApiData<AudioBible[]>(
    catalogKey,
    async (discard) => {
      try {
        if (isVersionIdDecidablyUnusable(versionId)) throwUnusableBibleVersion();
        if (getVersionFilterSnapshot().permittedLanguageTags !== undefined) {
          await getVersion(apiClient, versionId);
        }
        return await loadCatalog(client, versionId);
      } catch (error) {
        if (error instanceof Error && getHttpStatus(error) === 403) discard();
        throw error;
      }
    },
    { enabled, keepPreviousData: false, structuralSharing: false },
  );
  const [reconnect, retrySelection] = useReducer((count: number) => count + 1, 0);
  const { candidates, keys, attempt } = useMemo(() => {
    const selected = selectCandidates(catalog.data, passageId, versionId, options.select);
    return {
      ...eligibleRecordings(catalog.data ?? [], selected, options.exclude),
      attempt: reconnect,
    };
  }, [catalog.data, passageId, versionId, options.select, options.exclude, reconnect]);
  const chapterKey = [...keyBase, 'audioBibleClip', versionId, reference?.book, reference?.chapter];
  const passageKey = [...chapterKey, passageId, options.supportsHls];
  const clipKey = [...passageKey, ...keys];
  const clipIdentity = JSON.stringify(clipKey);
  const tokens = JSON.stringify(candidates);
  const clip = useApiData<CachedClip | null>(
    clipKey,
    (discard, getSignal) => {
      if (!reference) return Promise.resolve(null);
      const query = queryClient.getQueryCache().find({ queryKey: clipKey, exact: true });
      const request: ClipRequest = {
        tokens,
        keys,
        index: 0,
        recordings: (query && requests.get(query)?.recordings) ?? new Map(),
        denied: (query && restarts.get(query)) ?? new Set<string>(),
      };
      if (query) {
        restarts.delete(query);
        requests.set(query, request);
      }
      const signal = getSignal();
      const isActive = () => !signal.aborted && !!query?.isActive();
      function shareWithdrawal(denied: string, scope: 'chapter' | 'passage') {
        // Missing timings or playable sources only rule out this passage and capability.
        const queryKey = scope === 'chapter' ? chapterKey : passageKey;
        // Cancel stale reads before they can restore a withdrawn chapter.
        for (const other of queryClient.getQueryCache().findAll({ queryKey })) {
          if (other === query) continue;
          const lookup = requests.get(other);
          if (!lookup?.keys.includes(denied)) continue;
          withdraw(lookup, denied);
          const key = other.queryKey;
          const data = queryClient.getQueryData<CachedClip | null>(key);
          const fetching = other.state.fetchStatus === 'fetching';
          const pending = fetching && lookup.keys[lookup.index] === denied;
          const withdrawn = data && lookup.keys[data.index] === denied;
          // An unrelated in-flight read can continue, skipping this recording.
          if (fetching || withdrawn) lookup.denied.add(denied);
          if (!pending && !withdrawn) continue;
          const filters = { queryKey: key, exact: true };
          if (pending) void queryClient.cancelQueries(filters);
          if (withdrawn || !data) queryClient.setQueryData(key, null);
          if ((fetching && !pending) || !other.isActive()) continue;
          if (!lookup.keys.some((candidate) => !lookup.denied.has(candidate))) continue;
          restarts.set(other, lookup.denied);
          void queryClient.refetchQueries(filters);
        }
      }
      return findClip(
        client,
        reference,
        candidates,
        options.supportsHls,
        queryClient.getQueryData<CachedClip>(clipKey) ?? null,
        discard,
        shareWithdrawal,
        request,
        isActive,
      );
    },
    // Join in-flight refreshes shared by multiple cards.
    {
      enabled: enabled && candidates.length > 0,
      keepPreviousData: false,
      refetchOnReconnect: false,
      cancelRefetch: false,
    },
  );
  const { refetch: refetchCatalog } = catalog;
  const { refetch: refetchClip } = clip;
  const currentQuery = queryClient.getQueryCache().find({ queryKey: clipKey, exact: true });
  const refresh = useRef({ key: clipIdentity, tokens, attempt, pending: false });
  useEffect(() => {
    const previous = refresh.current;
    refresh.current = { key: clipIdentity, tokens, attempt, pending: false };
    // A new selection fetches automatically. Only refresh the same key explicitly.
    if (previous.key !== clipIdentity || !candidates.length) return;
    if (previous.tokens !== tokens) {
      // A second subscriber can already be revalidating with the old token.
      // Cancel those reads before subscribers join the new request.
      if (currentQuery && requests.get(currentQuery)?.tokens !== tokens) {
        void queryClient.cancelQueries({ queryKey: currentQuery.queryKey, exact: true });
        refetchClip();
      }
    } else if (previous.pending || previous.attempt !== attempt) refetchClip();
  }, [
    catalog.data,
    clipIdentity,
    refetchClip,
    attempt,
    candidates.length,
    tokens,
    queryClient,
    currentQuery,
  ]);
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
  const refreshingCatalog = useIsFetching({ queryKey: catalogKey, exact: true }, queryClient) > 0;
  const refreshingClip = useIsFetching({ queryKey: clipKey, exact: true }, queryClient) > 0;
  if (override) return override({ passageId, versionId }, options);
  // A failed refresh can leave the cache empty after a different narrator was
  // withdrawn. Keep only a still-eligible session owned by this exact query.
  const active = options.activeClip;
  const retain =
    enabled &&
    (refreshingClip || !!clip.error) &&
    currentQuery &&
    active?.recordingKey &&
    active.withdrawal &&
    !active.withdrawal.aborted &&
    requests.get(currentQuery)?.recordings.get(active.recordingKey)?.signal === active.withdrawal;
  return {
    data: clip.data?.clip ?? (retain ? active : null),
    loading:
      catalog.loading ||
      clip.loading ||
      (!!clip.error && refreshingCatalog) ||
      (enabled && refreshingClip && !clip.data),
    error: catalog.error ?? clip.error,
    refetch,
  };
}
