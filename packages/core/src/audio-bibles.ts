import type { ApiClient } from './client';
import { getHttpStatus } from './client';
import type { Collection } from './types';
import { BibleBookIdSchema, BibleBookSchema, type BibleBook } from './schemas/book';
import { BibleChapterSchema, type BibleChapter } from './schemas/chapter';
import {
  AudioBibleChapterIdSchema,
  AudioBibleChapterSchema,
  AudioBibleCollectionWireSchema,
  AudioBibleIdSchema,
  AudioBibleIndexSchema,
  AudioBibleSchema,
  GetAudioBiblesOptionsSchema,
  type AudioBible,
  type AudioBibleChapter,
  type AudioBibleIndex,
  type GetAudioBiblesOptions,
} from './schemas/audio-bible';
import { object } from './schemas/object';
import * as z from 'zod/mini';
import { YouVersionPlatformConfiguration } from './YouVersionPlatformConfiguration';

export type { GetAudioBiblesOptions };

const AUDIO_BIBLES_PATH = '/v1/audio-bibles';

const BookCollectionSchema = object({ data: z.array(BibleBookSchema) });
const ChapterCollectionSchema = object({ data: z.array(BibleChapterSchema) });

type AudioBiblesQuery = {
  bible_id?: number;
  'language_ranges[]'?: string[];
  'stable_ids[]'?: string[];
  page_size?: number;
  page_token?: string;
};

/**
 * Client for the Audio Bibles API at `/v1/audio-bibles`.
 *
 * Every call uses the app key on `ApiClient` and works signed out. The catalog
 * is scoped to the app, and the server applies licensing. When a token is
 * passed or a signed-in session has an unexpired one, it is sent as
 * `Authorization: Bearer` for request telemetry only.
 *
 * Recording ids and page tokens are opaque: pass them back unchanged. An id is
 * issued by the listing that returned it and can differ in another listing.
 *
 * Failures:
 * - Invalid ids or options throw the schema error before any request.
 * - Catalog HTTP 204 (no match, or past the last page) returns an empty final page.
 * - `getChapter` returns `null` on HTTP 404: the recording or chapter has no
 *   audio for this app. Other routes throw on 404.
 * - A body that breaks the contract throws an error whose message starts with
 *   `Unexpected audio Bibles API response`.
 * - Other non-2xx responses throw. Read the status with `getHttpStatus`.
 */
export class AudioBiblesClient {
  private client: ApiClient;

  /** @param client The API client to use for requests. */
  constructor(client: ApiClient) {
    this.client = client;
  }

  /**
   * Lists recordings the app can play, in catalog order, or in rank order
   * when `bible_id` is set. Keep filters unchanged across pages.
   * @param options Bible version, language and stable recording filters, and pagination.
   * @param accessToken Optional access token, sent for telemetry only.
   * @returns One page in server order. `next_page_token` is `null` on the last
   *   page. An empty page with no `total_size` means HTTP 204.
   */
  async getAudioBibles(
    options: GetAudioBiblesOptions = {},
    accessToken?: string,
  ): Promise<Collection<AudioBible>> {
    const parsed = GetAudioBiblesOptionsSchema.parse(options);
    const query: AudioBiblesQuery = {};
    if (parsed.bible_id !== undefined) query.bible_id = parsed.bible_id;
    if (parsed.language_ranges !== undefined) {
      query['language_ranges[]'] = [...parsed.language_ranges];
    }
    if (parsed.stable_ids !== undefined) query['stable_ids[]'] = [...parsed.stable_ids];
    if (parsed.page_size !== undefined) query.page_size = parsed.page_size;
    if (parsed.page_token != null) query.page_token = parsed.page_token;

    const response = await this.client.getWithStatus<unknown>(
      AUDIO_BIBLES_PATH,
      query,
      telemetryHeaders(accessToken),
    );
    if (response.status === 204) {
      return { data: [], next_page_token: null };
    }
    const parsedPage = AudioBibleCollectionWireSchema.safeParse(response.data);
    if (!parsedPage.success) throw contractError(parsedPage.error);
    const page = parsedPage.data;
    return {
      data: page.data,
      next_page_token: page.next_page_token || null,
      total_size: page.total_size,
    };
  }

  /**
   * Fetches a recording's metadata.
   * @param audioBibleId A recording id from a listing, passed unchanged.
   * @param accessToken Optional access token, sent for telemetry only.
   * @throws Status 404 when no recording the app can play has this id.
   */
  async getAudioBible(audioBibleId: string, accessToken?: string): Promise<AudioBible> {
    return this.getResource(AudioBibleSchema, audioBibleId, [], accessToken);
  }

  /**
   * Fetches the recording's books, chapters, and verses. An indexed chapter may
   * have no audio; check `getChapter` before offering playback.
   * @throws Status 404 when no recording the app can play has this id.
   */
  async getIndex(audioBibleId: string, accessToken?: string): Promise<AudioBibleIndex> {
    return this.getResource(AudioBibleIndexSchema, audioBibleId, ['index'], accessToken);
  }

  /**
   * Lists the recording's books. A partly recorded book also lists chapters
   * without audio.
   * @throws Status 404 when no recording the app can play has this id.
   */
  async getBooks(audioBibleId: string, accessToken?: string): Promise<BibleBook[]> {
    const books = await this.getResource(
      BookCollectionSchema,
      audioBibleId,
      ['books'],
      accessToken,
    );
    return books.data;
  }

  /**
   * Fetches one book of the recording.
   * @throws Status 404 when the recording does not have this book.
   */
  async getBook(audioBibleId: string, bookId: string, accessToken?: string): Promise<BibleBook> {
    const book = BibleBookIdSchema.parse(bookId);
    return this.getResource(BibleBookSchema, audioBibleId, ['books', book], accessToken);
  }

  /**
   * Lists a book's chapters. The list can include chapters without audio.
   * @throws Status 404 when the recording does not have this book.
   */
  async getChapters(
    audioBibleId: string,
    bookId: string,
    accessToken?: string,
  ): Promise<BibleChapter[]> {
    const book = BibleBookIdSchema.parse(bookId);
    const path = ['books', book, 'chapters'];
    const chapters = await this.getResource(
      ChapterCollectionSchema,
      audioBibleId,
      path,
      accessToken,
    );
    return chapters.data;
  }

  /**
   * Fetches a playable chapter: its duration, seekable playback sources, and
   * optional verse timings. This is the authority on playback, even for a
   * chapter the index lists. Load each playback URL as given.
   * @param chapterId Chapter id from the index or chapter list, such as `"3"`.
   * @returns The chapter, or `null` on HTTP 404 when the recording or the
   *   chapter has no audio for this app.
   */
  async getChapter(
    audioBibleId: string,
    bookId: string,
    chapterId: string,
    accessToken?: string,
  ): Promise<AudioBibleChapter | null> {
    const book = BibleBookIdSchema.parse(bookId);
    const chapter = AudioBibleChapterIdSchema.parse(chapterId);
    const path = ['books', book, 'chapters', chapter];
    return this.getResource(AudioBibleChapterSchema, audioBibleId, path, accessToken).catch(
      nullOnNotFound,
    );
  }

  private async getResource<T>(
    schema: z.ZodMiniType<T>,
    audioBibleId: string,
    path: string[],
    accessToken?: string,
  ): Promise<T> {
    const id = AudioBibleIdSchema.parse(audioBibleId);
    const segments = [id, ...path].map(encodeURIComponent).join('/');
    const body = await this.client.get<unknown>(
      `${AUDIO_BIBLES_PATH}/${segments}`,
      undefined,
      telemetryHeaders(accessToken),
    );
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw contractError(parsed.error);
    return parsed.data;
  }
}

/** Sends the caller's token, or the session's unexpired token, without requiring one. */
function telemetryHeaders(accessToken?: string): { Authorization: string } | undefined {
  const token = accessToken || sessionAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

function sessionAccessToken(): string | null {
  const token = YouVersionPlatformConfiguration.accessToken;
  const expiry = YouVersionPlatformConfiguration.tokenExpiryDate;
  if (!token || (expiry && expiry.getTime() <= Date.now())) return null;
  return token;
}

function contractError(error: z.core.$ZodError): Error {
  return new Error(`Unexpected audio Bibles API response: ${error.message}`);
}

/** The playable chapter's 404 means no audio for this app, not a failure. */
function nullOnNotFound(error: Error): null {
  if (getHttpStatus(error) === 404) return null;
  throw error;
}
