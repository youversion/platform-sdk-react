import * as z from 'zod/mini';
import { object } from './object';
import { BibleBookSchema } from './book';
import { BibleVersionIdSchema } from './version';
import { parseSearchLanguageRange } from './language-range';

/** One Audio Bible recording, as listed by the catalog or fetched by id. */
export const AudioBibleSchema = object({
  /**
   * Opaque id issued by this response. Pass it unchanged to every Audio Bible
   * route. The same recording can carry a different id in another listing, so
   * do not use it as a stable key.
   */
  id: z.string(),
  /** Durable recording key. Save this for `stable_ids` lookups, and use `id` for playback. */
  stable_id: z.string(),
  /** Title of the recording, for example `The Listener’s Bible®: NIV Edition`. */
  title: z.string(),
  /** True when several voices read the recording as a drama. */
  dramatized: z.boolean(),
  /** True when the recording's chapters give verse timings. Each chapter still says which it has. */
  has_timings: z.boolean(),
  /** Copyright text of the recording, or `null` when it has none. */
  copyright: z.nullable(z.string()),
  /** UUID of the organization that owns the recording, or `null` for a public recording. */
  organization_id: z.nullable(z.string()),
  /** Ids of the Bible versions the recording reads. */
  bible_ids: z.array(z.int()),
  /** BCP 47 tag of the language the recording reads. */
  language_tag: z.string(),
});

export type AudioBible = Readonly<z.infer<typeof AudioBibleSchema>>;

/** Catalog page envelope. */
export const AudioBibleCollectionWireSchema = object({
  data: z.array(AudioBibleSchema),
  next_page_token: z.optional(z.nullable(z.string())),
  total_size: z.int().check(z.nonnegative()),
});

/**
 * Books of a recording with their chapters and verses. A partly recorded book
 * also lists chapters that have no audio.
 */
export const AudioBibleIndexSchema = object({
  /** Text direction of the Bible version the recording reads, for example `ltr`. */
  text_direction: z.optional(z.string()),
  /** Books in the recording. Empty when the Bible version has none of the recording's books. */
  books: z.pipe(
    z.optional(z.nullable(z.array(BibleBookSchema))),
    z.transform((books) => books ?? []),
  ),
});

export type AudioBibleIndex = Readonly<z.infer<typeof AudioBibleIndexSchema>>;

// Keeps `'hls' | 'mp3'` autocompletion while accepting formats the server adds later.
// https://github.com/colinhacks/zod/discussions/4934#discussioncomment-13858053
const OpenPlaybackFormatSchema: z.ZodMiniType<string & {}> = z.string();

/** A seekable playback file of a chapter. */
const AudioBiblePlaybackSourceSchema = object({
  /** CDN URL of the file. Load it as given; it needs no app key. */
  url: z.string().check(z.minLength(1)),
  /** `hls` for an HLS playlist or `mp3` for a progressive MP3. Other formats may be added. */
  format: z.union([z.literal('hls'), z.literal('mp3'), OpenPlaybackFormatSchema]),
});

export type AudioBiblePlaybackSource = Readonly<z.infer<typeof AudioBiblePlaybackSourceSchema>>;

const MillisecondsSchema = z.int().check(z.nonnegative());

/** When a verse, or verses read together, play in the chapter's audio. */
const AudioBibleTimingSchema = object({
  /**
   * The verse or verses the span reads. Adjacent verses use the range form, such
   * as `JHN.3.16-17`; verses that are not adjacent are joined with `+`, such as
   * `JHN.3.16+JHN.3.18`.
   */
  passage_id: z.string(),
  /** Start of the span in milliseconds. `0` is a valid start. */
  start_ms: MillisecondsSchema,
  /** End of the span in milliseconds. The span excludes this instant. */
  end_ms: MillisecondsSchema,
});

export type AudioBibleTiming = Readonly<z.infer<typeof AudioBibleTimingSchema>>;

/** A playable chapter of a recording. */
export const AudioBibleChapterSchema = object({
  /** Chapter id within its book, for example `3`. */
  id: z.string(),
  /** Passage id of the chapter, for example `JHN.3`. */
  passage_id: z.string(),
  /** Length of the chapter's audio in milliseconds. */
  duration_ms: MillisecondsSchema,
  /** The chapter's HLS playlist and progressive MP3. Both support seeking. */
  playback_sources: z.array(AudioBiblePlaybackSourceSchema),
  /**
   * Verse timings in play order, or `null` when the recording has none for this
   * chapter. Lists only the verses the recording contains.
   */
  timings: z.nullable(z.array(AudioBibleTimingSchema)),
});

export type AudioBibleChapter = Readonly<z.infer<typeof AudioBibleChapterSchema>>;

/** Opaque recording id. Blank rejected; the value is otherwise sent unchanged. */
export const AudioBibleIdSchema = z
  .string()
  .check(z.refine((value) => value.trim().length > 0, 'Audio Bible ID must be a non-empty string'));

/** Chapter id within a book, as the index or chapter list returns it. */
export const AudioBibleChapterIdSchema = z
  .string()
  .check(
    z.trim(),
    z.minLength(1, 'Chapter ID must be 1 to 7 characters'),
    z.maxLength(7, 'Chapter ID must be 1 to 7 characters'),
  );

const PAGE_SIZE_ERROR = 'Page size must be an integer from 1 to 99';

export const GetAudioBiblesOptionsSchema = object({
  /**
   * Only recordings that read this Bible version, in rank order: most chapters
   * first, then undramatized before dramatized. Send the same value on every page.
   */
  bible_id: z.optional(BibleVersionIdSchema),
  /**
   * Ordered language ranges matched against each recording's `language_tag`,
   * sent as `language_ranges[]`. The page holds the recordings of the first
   * range that has any; `en` also matches regional tags such as `en-GB`.
   * Combines with `bible_id`: both apply. Normalized like search (`EN` → `en`,
   * `en_US` → `en-us`). Send the same ranges on every page.
   */
  language_ranges: z.optional(
    z.readonly(
      z
        .array(
          z.pipe(
            z.string(),
            z.transform((range) => parseSearchLanguageRange(range)),
          ),
        )
        .check(z.minLength(1, 'Pass at least one language range, or omit language_ranges')),
    ),
  ),
  /** Match any of 1 to 50 saved `stable_id` values. Send the same set on every page. */
  stable_ids: z.optional(
    z.readonly(
      z
        .array(
          z.string().check(z.regex(/^[A-Za-z0-9_-]{21}[AQgw]$/, 'Invalid stable recording ID')),
        )
        .check(z.minLength(1), z.maxLength(50)),
    ),
  ),
  /** Results per page, from 1 to 99. The API default is 25. May change between pages. */
  page_size: z.optional(
    z.int({ error: PAGE_SIZE_ERROR }).check(z.gte(1, PAGE_SIZE_ERROR), z.lte(99, PAGE_SIZE_ERROR)),
  ),
  /**
   * `next_page_token` from the previous page, passed unchanged. `null` and
   * omission both request the first page. Changing any filter between pages
   * fails with status 400.
   */
  page_token: z.optional(
    z.nullable(z.string().check(z.minLength(1, 'Page token must be a non-empty string'))),
  ),
});

export type GetAudioBiblesOptions = z.infer<typeof GetAudioBiblesOptionsSchema>;
