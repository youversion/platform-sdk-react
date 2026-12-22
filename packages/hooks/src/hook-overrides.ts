import type {
  BibleVersion,
  GetHighlightsOptions,
  GetLanguagesOptions,
} from '@youversion/platform-core';
import type { useAudioBibleRecordings } from './useAudioBibleRecordings';
import type { useAudioBibleClip } from './useAudioBibleClip';
import type { SharedReadOptions, UseApiDataOptions } from './useApiData';
import type { UseBooksResult } from './useBooks';
import type {
  ChapterNotesReadOptions,
  UseChapterNotesOptions,
  UseChapterNotesResult,
} from './useChapterNotes';
import type { UseHighlightsResult } from './useHighlights';
import type { UseLanguageResult } from './useLanguage';
import type { UseLanguagesResult } from './useLanguages';
import type { UseOrganizationsResult } from './useOrganizations';
import type { UsePassageProps, UsePassageResult } from './usePassage';
import type { UseBibleSearchProps, UseBibleSearchResult } from './useBibleSearch';
import type { UseUnifiedSearchProps, UseUnifiedSearchResult } from './useUnifiedSearch';
import type { UseVersionResult } from './useVersion';
import type { UseVersionsOptions, UseVersionsResult } from './useVersions';
import type { useVideos } from './useVideos';
import type { UseVerseOfTheDayResult } from './useVOTD';

/**
 * Test-only replacements for data hooks. When a key is set, the hook still
 * calls its inner hooks and skips fetch with `enabled: !override`, then
 * returns the override. Keep the override present for the whole mount; do
 * not add or remove it between renders.
 */
export type HookOverrides = {
  useAudioBibleRecordings?: typeof useAudioBibleRecordings;
  useAudioBibleClip?: typeof useAudioBibleClip;
  useBooks?: (versionId: number, options?: UseApiDataOptions) => UseBooksResult;
  useChapterNotes?: (
    options: UseChapterNotesOptions,
    apiOptions?: ChapterNotesReadOptions,
  ) => UseChapterNotesResult;
  useFilteredVersions?: (
    versions: BibleVersion[],
    searchTerm: string,
    selectedLanguage: string,
    recentVersions?: Pick<BibleVersion, 'id' | 'title' | 'localized_abbreviation'>[],
  ) => BibleVersion[];
  useHighlights?: (
    options: GetHighlightsOptions,
    apiOptions?: UseApiDataOptions,
  ) => UseHighlightsResult;
  useLanguage?: (languageId: string, apiOptions?: UseApiDataOptions) => UseLanguageResult;
  useLanguages?: (
    options?: GetLanguagesOptions,
    apiOptions?: UseApiDataOptions,
  ) => UseLanguagesResult;
  useOrganizations?: (organizationIds: (string | null | undefined)[]) => UseOrganizationsResult;
  usePassage?: (props: UsePassageProps) => UsePassageResult;
  useBibleSearch?: (props: UseBibleSearchProps) => UseBibleSearchResult;
  // Method syntax keeps overrides typed with the narrower v3 props assignable.
  useUnifiedSearch?(
    props: UseUnifiedSearchProps,
    apiOptions?: UseApiDataOptions,
  ): UseUnifiedSearchResult;
  useTheme?: () => 'light' | 'dark';
  useVideos?: typeof useVideos;
  useVersion?: (versionId: number, options?: SharedReadOptions) => UseVersionResult;
  useVersions?: (
    languageRanges?: string | string[],
    licenseId?: string | number,
    options?: UseVersionsOptions,
  ) => UseVersionsResult;
  useVerseOfTheDay?: (day: number, options?: UseApiDataOptions) => UseVerseOfTheDayResult;
};
