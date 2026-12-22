import type {
  SignInWithYouVersionPermission,
  SignInWithYouVersionResult,
} from '../SignInWithYouVersionResult';

// Re-export all schema-derived types from schemas
export type { BibleVersion } from '../schemas/version';
export type { BibleBook, BibleBookIntro, CANON } from '../schemas/book';
export type { BibleChapter } from '../schemas/chapter';
export type { BibleVerse } from '../schemas/verse';
export type { BiblePassage } from '../schemas/passage';
export type {
  BiblePassageDisplay,
  GetPassageDisplayOptions,
  PassageAttribution,
  PassageStylesheet,
} from '../schemas/passage-display';
export type { VOTD, VOTDResponse } from '../schemas/votd';
export type {
  BibleIndex,
  BibleIndexBook,
  BibleIndexBookIntro,
  BibleIndexChapter,
  BibleIndexVerse,
} from '../schemas/bible-index';
export type { Language } from '../schemas/language';
export type { User } from '../schemas/user';
export type { Highlight, CreateHighlight } from '../schemas/highlight';
export type { CreateNote, Note, NotePassage, UpdateNote } from '../schemas/note';
export type {
  ContentLibrarySearchField,
  ContentLibrarySearchOptions,
  KnownSearchUserIntent,
  SearchImagesOptions,
  SearchImagesResponse,
  SearchQueries,
  SearchQuery,
  SearchImageHit,
  SearchTopic,
  SearchTopicsResponse,
  SearchUnifiedField,
  SearchUnifiedOptions,
  SearchUnifiedResponse,
  SearchVerseHit,
  SearchVersesOptions,
  SearchVersesResponse,
  SearchVideoHit,
} from '../schemas/search';
export type { SearchVideosOptions, SearchVideosResponse } from '../schemas/search-videos';
export type { Collection } from '../schemas/collection';
export type {
  AudioBible,
  AudioBibleChapter,
  AudioBibleIndex,
  AudioBiblePlaybackSource,
  AudioBibleTiming,
} from '../schemas/audio-bible';
export type { Organization, OrganizationAddress } from '../schemas/organization';
export type { VerseImage, GetImagesOptions } from '../schemas/image';
export type {
  GetVideoOptions,
  GetVideosOptions,
  VideoCollection,
  GetPlaylistOptions,
  GetPlaylistsOptions,
  ContentLibraryVideo,
  Video,
  VideoPlaylist,
  VideoPlaylistField,
  VideoPlaybackSource,
  VideoThumbnail,
  VideoThumbnailSize,
} from '../schemas/video';
export type { Font, FontVariant, FontSource } from '../schemas/font';
export type { License } from '../schemas/license';
export type { AppSummary } from '../schemas/app';

export interface ApiConfig {
  apiHost?: string;
  appKey: string;
  timeout?: number;
  /** Defaults to `YouVersionPlatformConfiguration.installationId`; omitted when empty. */
  installationId?: string;
  redirectUri?: string;
  /**
   * Extra HTTP headers merged into every request. Values here override the
   * SDK's built-in headers when keys collide — useful for wrappers (e.g. the
   * React Native Expo SDK) that need to replace `X-YVP-Sdk` with their own
   * identifier.
   */
  additionalHeaders?: Record<string, string>;
}

export type SignInWithYouVersionPermissionValues =
  (typeof SignInWithYouVersionPermission)[keyof typeof SignInWithYouVersionPermission];

export interface AuthenticationState {
  readonly isAuthenticated: boolean;
  readonly isLoading: boolean;
  readonly accessToken: string | null;
  readonly result: SignInWithYouVersionResult | null;
  readonly error: Error | null;
}

export type AuthenticationScopes = 'profile' | 'email' | 'read_notes' | 'write_notes';

export interface HighlightColor {
  id: number;
  color: string;
  label: string;
}
