import * as z from 'zod/mini';
import { object } from './object';
import { VideoIdSchema } from './video-id';
import { ContentLibraryVideoSchema, VideoFields, VideoPageFields } from './video-resource';

export { VideoIdSchema };
export {
  ContentLibraryVideoSchema,
  VideoPlaybackSourceSchema,
  VideoThumbnailSchema,
} from './video-resource';
export type { ContentLibraryVideo, VideoPlaybackSource, VideoThumbnail } from './video-resource';

const LegacyVideoSchema = object({
  ...VideoFields,
  /** Legacy numeric video identifier. */
  id: z.number(),
});

/** Legacy v3 video model with numeric IDs and Bible references. */
export type Video = Readonly<z.infer<typeof LegacyVideoSchema>>;

/** Supported thumbnail renditions. Omit the option for the full-size image. */
export const VideoThumbnailSizeSchema = z.enum(['thumb', 'card', 'full']);

export type VideoThumbnailSize = z.infer<typeof VideoThumbnailSizeSchema>;

export const GetVideoOptionsSchema = object({
  /** Language preference sent as `Accept-Language`. Omit to use the runtime's default. */
  acceptLanguage: z.optional(z.string().check(z.minLength(1))),
  /** Requested thumbnail rendition. Omit for the full-size image. */
  thumbnailSize: z.optional(VideoThumbnailSizeSchema),
});

export type GetVideoOptions = z.infer<typeof GetVideoOptionsSchema>;

const PLAYLIST_ID_ERROR = 'Playlist ID must be a 32-bit integer';

export const VideoPlaylistIdSchema = z
  .int({ error: PLAYLIST_ID_ERROR })
  .check(z.gte(-2_147_483_648, PLAYLIST_ID_ERROR), z.lte(2_147_483_647, PLAYLIST_ID_ERROR));

/** Full playlist wire shape used when field selection is not active. */
const VideoPlaylistFields = {
  id: VideoPlaylistIdSchema,
  title: z.string(),
  description: z.nullable(z.string()),
  type: z.string(),
  total: z.int(),
  videos: z.array(VideoIdSchema),
};

export const VideoPlaylistFullSchema = object(VideoPlaylistFields);

/** A video playlist. Fields are optional because collection field selection can omit any field. */
export const VideoPlaylistSchema = object({
  /** Playlist identifier. */
  id: z.optional(VideoPlaylistFields.id),
  /** Localized playlist title. */
  title: z.optional(VideoPlaylistFields.title),
  /** Localized description, or null when the playlist has none. */
  description: z.optional(VideoPlaylistFields.description),
  /** Upstream playlist type. */
  type: z.optional(VideoPlaylistFields.type),
  /** Number of videos in the playlist. */
  total: z.optional(VideoPlaylistFields.total),
  /** Ordered opaque video ids. */
  videos: z.optional(VideoPlaylistFields.videos),
});

export type VideoPlaylist = Readonly<z.infer<typeof VideoPlaylistSchema>>;

export const VideoPlaylistFieldSchema = z.keyof(VideoPlaylistSchema);
export type VideoPlaylistField = z.infer<typeof VideoPlaylistFieldSchema>;

const NextPageTokenSchema = z.pipe(
  z.optional(z.nullable(z.string())),
  z.transform((token): string | null => token ?? null),
);

export const GetVideosOptionsSchema = object({
  ...VideoPageFields,
  /** Include videos from any of these playlists. */
  playlistIds: z.optional(z.readonly(z.array(VideoPlaylistIdSchema))),
  /** Ordered basic language ranges within the requested Accept-Language preferences. */
  languageRanges: z.optional(
    z.readonly(z.array(z.string().check(z.regex(/^(?:\*|[a-z0-9]{1,8}(?:[-_][a-z0-9]{1,8})*)$/i)))),
  ),
  /** Whole seconds, inclusive minimum and exclusive maximum, e.g. `0-300` or `900-`. */
  runtimeRanges: z.optional(z.readonly(z.array(z.string().check(z.regex(/^\d+-\d*$/))))),
});

export type GetVideosOptions = z.infer<typeof GetVideosOptionsSchema>;

export const VideoCollectionSchema = object({
  data: z.array(ContentLibraryVideoSchema),
  next_page_token: NextPageTokenSchema,
  /** Upper bound for unfiltered requests. Use the cursor to determine whether to continue. */
  total_size: z.int32().check(z.nonnegative()),
});

export type VideoCollection = Readonly<z.infer<typeof VideoCollectionSchema>>;

export const VideoPlaylistCollectionSchema = object({
  data: z.array(VideoPlaylistSchema),
  next_page_token: NextPageTokenSchema,
});

export const VideoPlaylistFullCollectionSchema = object({
  data: z.array(VideoPlaylistFullSchema),
  next_page_token: NextPageTokenSchema,
});

const PLAYLIST_PAGE_SIZE_ERROR = 'Page size must be an integer from 1 to 99, or "*"';

export const GetPlaylistsOptionsSchema = object({
  /** Fields to include. Omit for full resources; wildcard page size requires 1–3 fields. */
  fields: z.optional(z.array(VideoPlaylistFieldSchema).check(z.minLength(1))),
  /** Results per page (1–99), or "*" with 1–3 selected fields. */
  pageSize: z.optional(
    z.union([
      z
        .int({ error: PLAYLIST_PAGE_SIZE_ERROR })
        .check(z.gte(1, PLAYLIST_PAGE_SIZE_ERROR), z.lte(99, PLAYLIST_PAGE_SIZE_ERROR)),
      z.literal('*'),
    ]),
  ),
  /** Opaque cursor. Omit or pass null for the first page; empty strings are preserved. */
  pageToken: z.optional(z.nullable(z.string())),
  /** Accept-Language preference. Defaults to English. */
  acceptLanguage: z.optional(z.string().check(z.minLength(1))),
});

export type GetPlaylistsOptions = z.infer<typeof GetPlaylistsOptionsSchema>;

export const GetPlaylistOptionsSchema = object({
  /** Accept-Language preference. Defaults to English. */
  acceptLanguage: z.optional(z.string().check(z.minLength(1))),
});

export type GetPlaylistOptions = z.infer<typeof GetPlaylistOptionsSchema>;
