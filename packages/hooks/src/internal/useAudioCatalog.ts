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

export type CatalogEntry = {
  recording: AudioBible;
  /** Opaque narrator preference. Never use this as an API recording ID. */
  recordingKey: string;
};

async function loadCatalog(client: AudioBiblesClient, versionId: number): Promise<CatalogEntry[]> {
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
  // Check the entire catalog before filtering. A host selection can hide a duplicate.
  const counts = new Map<string, number>();
  const entries = recordings.map((recording) => {
    const { id: _token, ...metadata } = recording;
    const recordingKey = JSON.stringify(metadata);
    counts.set(recordingKey, (counts.get(recordingKey) ?? 0) + 1);
    return { recording, recordingKey };
  });
  for (const entry of entries) {
    // Never infer a match across different tokens when narrator metadata collides.
    if (counts.get(entry.recordingKey) !== 1)
      entry.recordingKey = JSON.stringify([entry.recordingKey, entry.recording.id]);
  }
  return entries;
}

export function selectCandidates(
  catalog: readonly CatalogEntry[] | null,
  passageId: string,
  versionId: number,
  select: AudioBibleSelection | undefined,
  timedOnly = true,
): CatalogEntry[] {
  if (!catalog) return [];
  const allowed = new Map(
    catalog
      .filter(({ recording }) => !timedOnly || recording.has_timings)
      .map((entry) => [entry.recording.id, entry]),
  );
  if (!select) return [...allowed.values()];
  const selected = select(
    { passageId, versionId },
    catalog.map(({ recording }) => ({ ...recording, bible_ids: [...recording.bible_ids] })),
  );
  const candidates = new Map<string, CatalogEntry>();
  for (const { id } of selected) {
    const row = allowed.get(id);
    if (row) candidates.set(id, row);
  }
  return [...candidates.values()];
}

type AudioCatalogResult = {
  client: AudioBiblesClient;
  catalogKey: readonly unknown[];
  catalog: ReturnType<typeof useApiData<CatalogEntry[]>>;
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
  const owner = useId();
  const catalogKey = useMemo(() => {
    const key = [...keyBase, scope, versionId];
    if (scope === 'readerAudioCatalog') key.push(owner);
    return key;
  }, [keyBase, scope, versionId, owner]);
  const catalog = useApiData<CatalogEntry[]>(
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
  return { client, catalogKey, catalog };
}
