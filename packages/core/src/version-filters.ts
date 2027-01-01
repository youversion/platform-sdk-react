import * as z from 'zod/mini';
import { object } from './schemas/object';
import type { BibleVersion, Collection, Language } from './types';
import { versionFilterState, type VersionFilterState } from './version-filter-state';

export type VersionFilterCandidate = {
  id: number;
  languageTag?: string;
};

export function isVersionFilterActive(): boolean {
  return (
    versionFilterState.permittedVersionIds !== undefined ||
    versionFilterState.permittedLanguageTags !== undefined ||
    (versionFilterState.excludedVersionIds?.length ?? 0) > 0
  );
}

export function isLanguageFilterActive(): boolean {
  return versionFilterState.permittedLanguageTags !== undefined;
}

export function getVersionFilterSnapshot(): VersionFilterState {
  return {
    permittedVersionIds: versionFilterState.permittedVersionIds,
    excludedVersionIds: versionFilterState.excludedVersionIds,
    permittedLanguageTags: versionFilterState.permittedLanguageTags,
  };
}

/** True when the id alone is enough to refuse, without `language_tag`. */
export function isVersionIdDecidablyUnusable(versionId: number): boolean {
  const excluded = versionFilterState.excludedVersionIds;
  if (excluded?.includes(versionId)) return true;

  const permittedIds = versionFilterState.permittedVersionIds;
  return permittedIds !== undefined && !permittedIds.includes(versionId);
}

export function isUsableBibleVersion(candidate: VersionFilterCandidate): boolean {
  if (isVersionIdDecidablyUnusable(candidate.id)) return false;

  const permittedTags = versionFilterState.permittedLanguageTags;
  if (permittedTags === undefined) return true;
  if (candidate.languageTag === undefined) return false;
  return permittedTags.includes(candidate.languageTag);
}

export function isUsableLanguageTag(languageTag: string): boolean {
  const permittedTags = versionFilterState.permittedLanguageTags;
  return permittedTags === undefined || permittedTags.includes(languageTag);
}

export function throwUnusableBibleVersion(): never {
  throw Object.assign(new Error('This app is not allowed to access this Bible version.'), {
    status: 403,
  });
}

export function fieldsNeededForVersionFilter(
  fields?: readonly (keyof BibleVersion)[],
): (keyof BibleVersion)[] | undefined {
  if (!fields) return undefined;
  if (!isVersionFilterActive()) return [...fields];

  const next = new Set<keyof BibleVersion>(fields);
  next.add('id');
  if (isLanguageFilterActive()) {
    next.add('language_tag');
  }
  return [...next];
}

export function fieldsNeededForLanguageFilter(
  fields?: readonly (keyof Language)[],
): (keyof Language)[] | undefined {
  if (!fields) return undefined;
  if (!isLanguageFilterActive()) return [...fields];

  const next = new Set<keyof Language>(fields);
  next.add('id');
  return [...next];
}

/** Resume filtered reads without sending SDK cursor state to the API. */
const FILTER_PAGE_CURSOR_PREFIX = 'yv-vf1:';

const FilterPageCursorSchema = object({
  t: z.nullable(z.string()),
  s: z.int().check(z.nonnegative()),
  checkpoint: z.optional(object({ token: z.string(), count: z.int().check(z.positive()) })),
});

type FilterPageCursor = z.infer<typeof FilterPageCursorSchema>;

type FilterPageStart = {
  pageToken?: string;
  skip: number;
  checkpoint?: FilterPageCursor['checkpoint'];
};

function encodeFilterPageCursor(cursor: FilterPageCursor): string {
  return `${FILTER_PAGE_CURSOR_PREFIX}${JSON.stringify(cursor)}`;
}

function decodeFilterPageCursor(token: string): FilterPageCursor | undefined {
  if (!token.startsWith(FILTER_PAGE_CURSOR_PREFIX)) return undefined;
  try {
    const parsed = FilterPageCursorSchema.safeParse(
      JSON.parse(token.slice(FILTER_PAGE_CURSOR_PREFIX.length)),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function resolveFilterPageStart(startToken?: string): FilterPageStart {
  if (startToken === undefined) return { skip: 0 };
  const cursor = decodeFilterPageCursor(startToken);
  if (!cursor) return { pageToken: startToken, skip: 0 };
  return { pageToken: cursor.t ?? undefined, skip: cursor.s, checkpoint: cursor.checkpoint };
}

/**
 * Shared fetch tail for filtered paged lists (versions, languages): merges
 * filter-required fields into the query params, then returns one page or the
 * filtered walk, per filter state. Mutates `params` in place.
 */
export async function fetchFilteredCollection<T>(
  params: { 'fields[]'?: string[]; page_size?: number | '*' },
  options: { page_size?: number | '*'; page_token?: string },
  deps: {
    fieldsNeeded: () => string[] | undefined;
    isFilterActive: () => boolean;
    fetchPage: (pageToken?: string) => Promise<Collection<T>>;
    isUsable: (item: T) => boolean;
  },
): Promise<Collection<T>> {
  const filterFields = deps.fieldsNeeded();
  const pageSize = options.page_size;
  if (filterFields) {
    params['fields[]'] = filterFields;
    if (deps.isFilterActive() && pageSize === '*' && filterFields.length > 3) {
      // API rejects page_size=* with more than 3 fields. Keep pageSize='*' so
      // collectFilteredPage still walks every server page. Unfiltered *+>3
      // stays a loud schema reject — do not drop * on that path.
      delete params.page_size;
    }
  }

  if (!deps.isFilterActive()) {
    return deps.fetchPage(options.page_token);
  }

  return collectFilteredPage(deps.fetchPage, deps.isUsable, pageSize, options.page_token);
}

export async function collectFilteredPage<T>(
  fetchPage: (pageToken?: string) => Promise<Collection<T>>,
  isUsable: (item: T) => boolean,
  pageSize?: number | '*',
  startToken?: string,
): Promise<Collection<T>> {
  const start = resolveFilterPageStart(startToken);
  const visited = new Set<string>();
  let checkpoint = start.checkpoint;
  let fetchToken = start.pageToken;
  let skip = start.skip;
  const first = await fetchPage(fetchToken);
  let target = pageSize === '*' ? Infinity : pageSize;
  const collected: T[] = [];
  let page = first;

  while (true) {
    if (fetchToken !== undefined) visited.add(fetchToken);
    const next = page.next_page_token;
    if (next != null && (visited.has(next) || next === checkpoint?.token))
      throw new Error('Repeated filtered collection page token');

    // An empty server page does not tell us the default page size.
    if (target === undefined && page.data.length > 0) target = page.data.length;
    const usable = page.data.filter(isUsable).slice(skip);
    const take = usable.slice(0, (target ?? 0) - collected.length);
    collected.push(...take);

    if (usable.length > take.length) {
      return {
        data: collected,
        next_page_token: encodeFilterPageCursor({
          t: fetchToken ?? null,
          s: skip + take.length,
          checkpoint,
        }),
        total_size: first.total_size,
      };
    }

    skip = 0;
    // Across calls, remember one server token for exponentially longer intervals
    // (Brent's cycle detection). Resuming leftover rows doesn't advance the walk.
    if (fetchToken !== undefined && next != null && pageSize !== '*') {
      const count = (checkpoint?.count ?? 0) + 1;
      const token =
        !checkpoint || Number.isInteger(Math.log2(count)) ? fetchToken : checkpoint.token;
      checkpoint = { token, count };
    }
    if (next == null || collected.length === target) {
      return {
        data: collected,
        next_page_token:
          next != null && checkpoint
            ? encodeFilterPageCursor({ t: next, s: 0, checkpoint })
            : (next ?? null),
        total_size: pageSize === '*' ? collected.length : first.total_size,
      };
    }

    fetchToken = next;
    page = await fetchPage(fetchToken);
  }
}
