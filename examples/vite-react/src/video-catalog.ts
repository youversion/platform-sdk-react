import {
  VideosClient,
  searchVideos,
  type ContentLibraryVideo,
  type VideoPlaylist,
} from '@youversion/platform-react-ui';
import { OSIS_BOOK_NAMES, getBookOrder } from 'grab-bcv/books';
import { tryParsePassage, type ParsedPassage } from 'grab-bcv/parse';
import { createApiClient } from '@/api-client';

export type CatalogPlaylist = Readonly<Required<VideoPlaylist>>;

/** BibleProject, the publisher whose collections the sample app's key can list. */
const DEFAULT_ORGANIZATION_ID = '6a4552c4-96eb-4df9-aa89-b2cae8db310d';

/**
 * Video data for the Content tab, through the SDK's `VideosClient`. Collections belong to one
 * publisher: `VITE_YVP_VIDEO_ORGANIZATION_ID`, or BibleProject by default.
 */
export interface VideoCatalog {
  getPlaylists(): Promise<readonly CatalogPlaylist[]>;
  getPlaylist(playlistId: number): Promise<CatalogPlaylist>;
  getVideo(videoId: string): Promise<ContentLibraryVideo>;
  /**
   * Videos for a verse reference (`LUK.15`, "Luke 15", "jn 3:16") or a topic ("creation").
   * The API has no verse filter and finds nothing for references, so a reference searches its
   * book name and keeps the videos whose passages overlap it. Pass the previous result's
   * `nextPageToken` to continue; it is null once the results are exhausted.
   */
  search(query: string, pageToken: string | null): Promise<VideoSearchPage>;
}

export interface VideoSearchPage {
  readonly videos: readonly ContentLibraryVideo[];
  readonly nextPageToken: string | null;
}

/** Most search pages one Video Cards query reads. */
const SEARCH_PAGE_LIMIT = 4;

export function createVideoCatalog(): VideoCatalog {
  const organizationId =
    import.meta.env.VITE_YVP_VIDEO_ORGANIZATION_ID?.trim() || DEFAULT_ORGANIZATION_ID;
  // Clients are made per call, so a missing app key fails the load (shown as an error state)
  // instead of throwing while the screen renders.
  const videos = () => new VideosClient(createApiClient());
  return {
    async getPlaylists() {
      const client = videos();
      const ids = await client.getPlaylists(organizationId, { fields: ['id'], pageSize: '*' });
      return Promise.all(
        ids.data.flatMap((playlist) =>
          playlist.id === undefined ? [] : [client.getPlaylist(organizationId, playlist.id)],
        ),
      );
    },
    getPlaylist: (playlistId) => videos().getPlaylist(organizationId, playlistId),
    getVideo: (videoId) => videos().getVideo(videoId, { thumbnailSize: 'card' }),
    async search(query, startToken) {
      const parsed = tryParsePassage(query);
      const reference = parsed.ok ? parsed.value : null;
      const matches = (video: ContentLibraryVideo) =>
        reference === null ||
        [video.passage_id, ...(video.passage_ids ?? [])].some(
          (passageId) => passageId != null && overlaps(reference, passageId),
        );
      // Pages can be empty and still continue, and a verse's videos can sit past the first page
      // of its book's results, so follow continuation tokens up to a few pages per call and hand
      // back the cursor, so the caller can keep going.
      const found: ContentLibraryVideo[] = [];
      let pageToken = startToken;
      for (let page = 0; page < SEARCH_PAGE_LIMIT; page++) {
        const result = await searchVideos(
          createApiClient(),
          reference ? OSIS_BOOK_NAMES[reference.start.book] : query,
          { organizationIds: [organizationId], pageSize: reference ? 50 : 12, pageToken },
        );
        found.push(...result.videos.filter(matches));
        pageToken = result.nextPageToken;
        if (pageToken === null || (reference === null && found.length >= 12)) break;
      }
      return { videos: found, nextPageToken: pageToken };
    },
  };
}

/**
 * The passage Read in Bible opens: the earliest one in Bible order. The API lists a video's
 * passages unordered (Genesis 1's commentary lists GEN.3.14 first and GEN.1 last).
 */
export function primaryPassage(video: ContentLibraryVideo): string | null {
  let best: { id: string; rank: number } | null = null;
  for (const id of [video.passage_id, ...(video.passage_ids ?? [])]) {
    if (id == null) continue;
    const parsed = tryParsePassage(id);
    if (!parsed.ok) continue;
    const { book, chapter, verse } = parsed.value.start;
    const rank = (getBookOrder(book) ?? 999) * 1_000_000 + chapter * 1000 + (verse ?? 0);
    if (!best || rank < best.rank) best = { id, rank };
  }
  return best?.id ?? null;
}

/** Whether a video's passage ID shares at least one verse with the searched reference. */
function overlaps(reference: ParsedPassage, passageId: string): boolean {
  const parsed = tryParsePassage(passageId);
  if (!parsed.ok) return false;
  const passage = parsed.value;
  if (passage.start.book !== reference.start.book) return false;
  // Chapter-only references span every verse in their chapters.
  const first = (point: ParsedPassage['start']) => point.chapter * 1000 + (point.verse ?? 0);
  const last = (point: ParsedPassage['end']) => point.chapter * 1000 + (point.verse ?? 999);
  return first(passage.start) <= last(reference.end) && first(reference.start) <= last(passage.end);
}

export function formatRuntime(seconds: number | null | undefined): string {
  if (seconds == null) return '';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}
