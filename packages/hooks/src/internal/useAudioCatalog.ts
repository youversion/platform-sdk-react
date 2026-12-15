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
import type { AudioBibleSelection } from '../useAudioBibleClip';
import { useApiData } from '../useApiData';
import { useApiClient } from './useApiClient';
import { useQueryKeyBase } from './useQueryKeyBase';

export type AudioCatalogEntry = {
  recording: AudioBible;
  /** Opaque narrator preference. Never use this as an API recording ID. */
  recordingKey: string;
};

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
  const recordingKeyCounts = new Map<string, number>();
  const entries = recordings.map((recording) => {
    const { id: _token, ...metadata } = recording;
    const recordingKey = JSON.stringify(metadata);
    recordingKeyCounts.set(recordingKey, (recordingKeyCounts.get(recordingKey) ?? 0) + 1);
    return { recording, recordingKey };
  });
  for (const entry of entries) {
    // Never infer a match across different tokens when narrator metadata collides.
    if (recordingKeyCounts.get(entry.recordingKey) !== 1)
      entry.recordingKey = JSON.stringify([entry.recordingKey, entry.recording.id]);
  }
  return entries;
}

export function selectRecordingCandidates(
  catalog: readonly AudioCatalogEntry[] | null,
  passageId: string,
  versionId: number,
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
    { passageId, versionId },
    catalog.map(({ recording }) => ({ ...recording, bible_ids: [...recording.bible_ids] })),
  );
  const candidatesById = new Map<string, AudioCatalogEntry>();
  for (const { id } of hostSelectedRecordings) {
    const catalogEntry = eligibleEntriesById.get(id);
    if (catalogEntry) candidatesById.set(id, catalogEntry);
  }
  return [...candidatesById.values()];
}

type AudioCatalogResult = {
  client: AudioBiblesClient;
  catalogKey: readonly unknown[];
  catalog: ReturnType<typeof useApiData<AudioCatalogEntry[]>>;
};

export function useAudioCatalog(
  versionId: number,
  enabled: boolean,
  scope: 'audioBibleCatalog' | 'readerAudioCatalog',
): AudioCatalogResult {
  const keyBase = useQueryKeyBase();
  const apiClient = useApiClient();
  const client = useMemo(() => new AudioBiblesClient(apiClient), [apiClient]);
  // Mount revalidation must never rotate another Reader's active listing.
  const catalogInstanceId = useId();
  const catalogKey = useMemo(() => {
    const key = [...keyBase, scope, versionId];
    if (scope === 'readerAudioCatalog') key.push(catalogInstanceId);
    return key;
  }, [keyBase, scope, versionId, catalogInstanceId]);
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
