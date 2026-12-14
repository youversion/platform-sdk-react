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

export function selectCandidates(
  catalog: readonly AudioBible[] | null,
  passageId: string,
  versionId: number,
  select: AudioBibleSelection | undefined,
  timedOnly = true,
): AudioBible[] {
  if (!catalog) return [];
  const allowed = new Map(
    catalog.filter((recording) => !timedOnly || recording.has_timings).map((row) => [row.id, row]),
  );
  const selected = select
    ? select(
        { passageId, versionId },
        catalog.map((recording) => ({ ...recording, bible_ids: [...recording.bible_ids] })),
      )
    : catalog;
  const candidates = new Map<string, AudioBible>();
  for (const { id } of selected) {
    const row = allowed.get(id);
    if (row) candidates.set(id, row);
  }
  return [...candidates.values()];
}

/** Match narrators by metadata only when it identifies exactly one catalog row. */
export function recordingKeys(catalog: readonly AudioBible[]): Map<string, string> {
  const byId = new Map<string, string>();
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const { id, ...metadata } of catalog) {
    const key = JSON.stringify(metadata);
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
    byId.set(id, key);
  }
  for (const [id, key] of byId) {
    if (ambiguous.has(key)) byId.delete(id);
  }
  return byId;
}

// Even byte-identical rows can carry tokens reissued by a later listing.
let nextListing = 0;

type AudioCatalogResult = {
  client: AudioBiblesClient;
  catalogKey: readonly unknown[];
  listing: number | undefined;
  catalog: ReturnType<typeof useApiData<AudioBible[]>>;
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
  const catalogKey = [...keyBase, scope, versionId];
  if (scope === 'readerAudioCatalog') catalogKey.push(owner);
  const catalog = useApiData<{ listing: number; rows: AudioBible[] }>(
    catalogKey,
    async (discard) => {
      try {
        if (isVersionIdDecidablyUnusable(versionId)) throwUnusableBibleVersion();
        if (getVersionFilterSnapshot().permittedLanguageTags !== undefined) {
          await getVersion(apiClient, versionId);
        }
        const rows = await loadCatalog(client, versionId);
        return { listing: ++nextListing, rows };
      } catch (error) {
        if (error instanceof Error && getHttpStatus(error) === 403) discard();
        throw error;
      }
    },
    { enabled, keepPreviousData: false, structuralSharing: false },
  );
  return {
    client,
    catalogKey,
    listing: catalog.data?.listing,
    catalog: { ...catalog, data: catalog.data?.rows ?? null },
  };
}
