import { useId, useMemo } from 'react';
import {
  AudioBiblesClient,
  getHttpStatus,
  getVersion,
  getVersionFilterSnapshot,
  isVersionIdDecidablyUnusable,
  throwUnusableBibleVersion,
  type AudioBible,
} from '@youversion/platform-core';
import type { AudioBibleReference, AudioBibleSelection } from '../audio-bible-selection';
import { useApiData } from '../useApiData';
import { useApiClient } from './useApiClient';
import { useQueryKeyBase } from './useQueryKeyBase';

export type AudioCatalogEntry = Readonly<{
  recording: AudioBible;
  /** Opaque narrator preference. Never use this as an API recording ID. */
  recordingKey: string;
}>;

async function loadCatalog(
  client: AudioBiblesClient,
  versionId: number,
): Promise<AudioCatalogEntry[]> {
  const recordings: AudioBible[] = [];
  const seenPageTokens = new Set<string>();
  let pageToken: string | null = null;
  do {
    const page = await client.getAudioBibles({ bible_id: versionId, page_token: pageToken });
    recordings.push(...page.data);
    pageToken = page.next_page_token ?? null;
    if (pageToken && seenPageTokens.has(pageToken))
      throw new Error('Repeated Audio Bible catalog page token');
    if (pageToken) seenPageTokens.add(pageToken);
  } while (pageToken);
  // Check the entire catalog before filtering. A host selection can hide a duplicate.
  const stableIdCounts = new Map<string, number>();
  for (const { stable_id } of recordings) {
    stableIdCounts.set(stable_id, (stableIdCounts.get(stable_id) ?? 0) + 1);
  }
  return recordings.map((recording) => {
    // Ambiguous rows can only be matched within the current listing.
    const key = [recording.stable_id];
    if (!recording.stable_id || stableIdCounts.get(recording.stable_id) !== 1)
      key.push(recording.id);
    return { recording, recordingKey: JSON.stringify(key) };
  });
}

export function selectRecordingCandidates(
  catalog: readonly AudioCatalogEntry[] | null,
  reference: AudioBibleReference,
  select: AudioBibleSelection | undefined,
  requiresTimings = true,
): AudioCatalogEntry[] {
  if (!catalog) return [];
  const eligibleEntriesById = new Map(
    catalog
      .filter(({ recording }) => !requiresTimings || recording.has_timings)
      .map((entry) => [entry.recording.id, entry]),
  );
  if (!select) return [...eligibleEntriesById.values()];
  const hostSelectedRecordings = select(
    reference,
    catalog.map(({ recording }) => ({ ...recording, bible_ids: [...recording.bible_ids] })),
  );
  const candidatesById = new Map<string, AudioCatalogEntry>();
  for (const { id } of hostSelectedRecordings) {
    const catalogEntry = eligibleEntriesById.get(id);
    if (catalogEntry) candidatesById.set(id, catalogEntry);
  }
  return [...candidatesById.values()];
}

type CatalogKey =
  | readonly [...ReturnType<typeof useQueryKeyBase>, 'audioBibleCatalog', number]
  | readonly [...ReturnType<typeof useQueryKeyBase>, 'readerAudioCatalog', number, string];

type AudioCatalogResult = {
  client: AudioBiblesClient;
  catalogKey: CatalogKey;
  catalog: ReturnType<typeof useApiData<AudioCatalogEntry[]>>;
};

export function useAudioCatalog(
  versionId: number,
  { enabled, shareCatalog }: { enabled: boolean; shareCatalog: boolean },
): AudioCatalogResult {
  const keyBase = useQueryKeyBase();
  const apiClient = useApiClient();
  const client = useMemo(() => new AudioBiblesClient(apiClient), [apiClient]);
  // Mount revalidation must never rotate another Reader's active listing.
  const catalogInstanceId = useId();
  const catalogKey = useMemo<CatalogKey>(
    () =>
      shareCatalog
        ? [...keyBase, 'audioBibleCatalog', versionId]
        : [...keyBase, 'readerAudioCatalog', versionId, catalogInstanceId],
    [keyBase, shareCatalog, versionId, catalogInstanceId],
  );
  const catalog = useApiData<AudioCatalogEntry[]>(
    catalogKey,
    async (_context, discard) => {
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
  return { client, catalogKey, catalog };
}
