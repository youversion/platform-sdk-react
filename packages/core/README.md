![License](https://img.shields.io/badge/license-Apache%202.0-blue)

# @youversion/platform-core

A type-safe TypeScript SDK for accessing the YouVersion Platform APIs. Get Bible content and build Bible-based applications.

## When to use this package

Use `@youversion/platform-core` when you need:
- ✅ Direct access to YouVersion Platform APIs
- ✅ Server-side/Node.js Bible data fetching
- ✅ Full control over API calls and data handling
- ✅ Minimal dependencies (works anywhere JavaScript runs)

**Use other packages instead if:**
- ❌ Building React components → Use [@youversion/platform-react-hooks](../hooks/README.md) for hooks with state management
- ❌ Need ready-made UI → Use [@youversion/platform-react-ui](../ui/README.md) for production-ready components

## Install

```bash
pnpm add @youversion/platform-core
```

Get your App Key at [platform.youversion.com](https://platform.youversion.com/)

## Usage

```ts
import {
  ApiClient,
  BibleClient,
  SearchClient,
  YouVersionPlatformConfiguration,
} from '@youversion/platform-core';

const apiClient = new ApiClient({
  appKey: 'YOUR_APP_KEY',
});
const bibleClient = new BibleClient(apiClient);

// Optional: limit which Bible versions this app may use (YPE-4657)
YouVersionPlatformConfiguration.permittedLanguageTags = ['en'];
YouVersionPlatformConfiguration.permittedVersionIds = [111, 3034];
YouVersionPlatformConfiguration.excludedVersionIds = [4212];

// Find available Bible versions in English
const versions = await bibleClient.getVersions('en*');
console.log(versions.data[0].title);

// Fetch the html text of John 3:16 in that first Bible version
const passage = await bibleClient.getPassage(versions.data[0].id, 'JHN.3.16');
console.log(passage.content);

// Search (`/v1/*` endpoints; requires an app key authorized for Search)
const searchClient = new SearchClient(apiClient);
const trending = await searchClient.getTrendingQueries('en');
const verses = await searchClient.searchVerses('faith', versions.data[0].id, {
  pageSize: 10,
});
const unified = await searchClient.searchUnified('psalm 23', versions.data[0].id, 'en', {
  fields: ['verses', 'topics'],
});
console.log(trending.queries[0]?.text, verses.verses[0]?.id, unified.topics[0]?.text);
```

### Notes

`NotesClient` lists, fetches, creates, updates, and deletes the signed-in user's
notes through `/v1/notes`. Reads require `read_notes` and writes require
`write_notes`. With `YouVersionAPIUsers.signIn`, pass these as OAuth scopes in the
second argument, not as data-exchange permissions. Pass an OAuth access token
explicitly outside a signed-in browser session.

```ts
import { ApiClient, NotesClient } from '@youversion/platform-core';

const notes = new NotesClient(new ApiClient({ appKey: 'YOUR_APP_KEY' }));
const filters = { version_id: 3034, passage_id: 'JHN.3' };
const page = await notes.getNotes(filters, accessToken);
if (page.next_page_token !== null) {
  await notes.getNotes({ ...filters, page_token: page.next_page_token }, accessToken);
}

const note = await notes.createNote(
  { request_id: crypto.randomUUID(), content: 'Trust in God.', status: 'private' },
  accessToken,
);
await notes.updateNote(note.id, { title: 'Morning reflection' }, accessToken);
```

For the unchanged SDK session, a Notes collection 403 removes only its local
`read_notes` grant and notifies mounted providers to discard private Notes. A
collection 401 reports authentication failure without removing that grant.
Version-preflight failures and explicit tokens belonging to another session never
revoke the stored grant.

Keep the filters unchanged when paging. A page can be empty and still have a
next token. Generate a UUID for each new note and reuse it if you retry that
create. For updates, omit fields to keep their values or pass `null` to clear
`title`, `color`, `passage`, `language_tag`, or `tags`.

`NotesClient` checks the app's Bible version filter when you supply `version_id`
to a list query or a passage to create or update. A malformed passage in an API
response is omitted without losing the note's text or the rest of the page.
List responses skip notes with other malformed fields while preserving valid notes
and the continuation token, even if no notes remain on that page. Invalid list
envelopes and invalid single-note responses still reject.
If your app caches highlights, refetch the affected chapter's highlights after
creating, updating, or deleting a colored note attached to a passage.

### Audio Bibles

`AudioBiblesClient` reads the Audio Bibles API at `/v1/audio-bibles`.
It works signed out. When a user is signed in, their token goes along for
request telemetry only; the server decides what the app may play.

Save `recording.stable_id` to remember a listener's choice. To find it again,
call `audio.getAudioBibles({ stable_ids: [savedId] })` with up to 50 saved IDs.
Use the returned `recording.id` for playback because it can change between listings.
Keep all filters the same across pages and pass page tokens back unchanged.

```ts
import { ApiClient, AudioBiblesClient } from '@youversion/platform-core';

const audio = new AudioBiblesClient(new ApiClient({ appKey: 'YOUR_APP_KEY' }));
const audioElement = new Audio(); // Browser playback

const page = await audio.getAudioBibles({ language_ranges: ['en'], page_size: 10 });
const [recording] = page.data; // An empty page means no recording matches.
if (recording) {
  const chapter = await audio.getChapter(recording.id, 'JHN', '3');
  if (chapter === null) {
    console.log('No audio for this chapter'); // The index can list it anyway.
  } else {
    const mp3 = chapter.playback_sources.find((source) => source.format === 'mp3');
    // Load the URL as given. Each timing's end_ms is exclusive; timings can be null.
    if (mp3) audioElement.src = mp3.url;
  }
}
```

### Verse-art images

`ImagesClient` reads image metadata from `GET /v1/images`. Image bytes stay on
the CDN. Set `size` to `thumb`, `card`, or `full` on `image_url` when you want
a smaller rendition.

```ts
import { ApiClient, BibleClient, ImagesClient, SearchClient } from '@youversion/platform-core';

const apiClient = new ApiClient({ appKey: 'YOUR_APP_KEY' });
const images = new ImagesClient(apiClient);
const search = new SearchClient(apiClient);
const bibleClient = new BibleClient(apiClient);

const page = await images.getImages({
  passage_id: 'JHN.3.16',
  language_ranges: ['en', 'es'],
  page_size: 12,
});

const [first] = page.data;
if (!first) {
  console.log('No images for that filter');
} else {
  const image = await images.getImage(first.id);
  const url = new URL(image.image_url);
  url.searchParams.set('size', 'card');
}
```

Search verse-art images with `searchImages`. Keep the query, version id, and `pageSize` the same on every page. Pass `nextPageToken` back as `pageToken`. The last page uses `null`. An earlier page can be empty and still return a token, including an empty string. Pass each hit `id` to `getImage` unchanged.

```ts
let pageToken: string | null = null;

do {
  const options: { pageSize: number; pageToken?: string } = { pageSize: 10 };
  if (pageToken !== null) {
    options.pageToken = pageToken;
  }
  const found = await search.searchImages('love', 111, options);
  for (const hit of found.images) {
    const image = await images.getImage(hit.id);
    console.log(hit.passageId, image.image_url);
  }
  pageToken = found.nextPageToken;
} while (pageToken !== null);
```

`getVOTD` and `getAllVOTDs` call `GET /v1/verse-of-the-days`. Omit `language_ranges` when you want no language query. Supplied ranges are trimmed, lowercased, and normalized from underscores to hyphens (`' EN '` becomes `en`; `en_US` becomes `en-us`). Invalid Basic Language Ranges are rejected before the request. Valid ranges are sent in the supplied order as repeated `language_ranges[]` parameters. The response keeps `day` and `passage_id`. `image_id` is `null` when the API omits it or sends null. Any other string stays unchanged. Pass that string to `getImage`.

```ts
const today = await bibleClient.getVOTD(1, { language_ranges: ['en', 'es'] });
if (today.image_id != null) {
  const curated = await images.getImage(today.image_id);
  console.log(today.day, today.passage_id, curated.image_url);
}

const calendar = await bibleClient.getAllVOTDs({ language_ranges: ['en'] });
console.log(calendar.data[0]?.passage_id, calendar.data[0]?.image_id);
```

`next_page_token` is `null` on the last page. Pass that value back as
`page_token`, including `null`, to request the next page or the first page.
`total_size` is present only when the API sends a number, which it does when
`passage_id` is set. That value is the server's count and can exceed
`data.length` when off-contract records were dropped from the page. A null or
missing total is omitted. `0` is kept.

A blank `passage_id` is rejected before the request. Pass a single verse or a
verse range, such as `JHN.3.16` or `JHN.3.16-18`.

Unified search returns one snapshot of top results, not the entire verse result
set. Omit `fields` for the stable endpoint's default selection, or pass a nonempty
selection. Explicitly include `videos` to request video hits.
`userIntent` accepts `unknown`, `topical`, `text`, or `reference`; response intent
strings remain open-ended.

Unified responses now always include a `videos` array, including stable-route
searches that return `videos: []`. This adds an enumerable property to returned
objects, so JSON output, exact snapshots, and `keyof SearchUnifiedResponse` include
it. The public type keeps the property optional for existing fixtures and hook
overrides.

Explicit video selection is available through core `SearchClient.searchUnified`
with `ContentLibrarySearchOptions`. The existing React `useUnifiedSearch` hook
continues to accept only `verses`, `topics`, and `images`. For options shared with
the hook, use `SearchUnifiedOptions` or `UseUnifiedSearchProps` rather than deriving
the wider core selection from `Parameters<SearchClient['searchUnified']>`.

`SearchClient.searchVideos` accepts `organizationIds` as UUID filters combined with
OR. Omit the option or pass `[]` to search all organizations accessible to the app.

The SDK also accepts `fields: ['images']` and maps image hits to `{ id, passageId }`,
not image URLs. Image selection requires backend support. A production check on
2026-10-20 returned HTTP 400 for `fields: ['images']`; successful verse/topic
responses omitted images, which the SDK returns as `images: []`.

### Video details, playlists, and search

There are three ways to find videos:

- Browse the licensed catalog. `VideosClient.getVideos()` returns one page of
  full videos with playback sources. No search term or publisher is required.
- Search by text. Unified search returns video IDs; pass each ID unchanged to
  `VideosClient.getVideo`. Dedicated `SearchClient.searchVideos` returns full
  video resources, including playback sources, so a second detail request is
  usually unnecessary.
- Browse an organization's playlists. `VideosClient.getPlaylists` returns a
  collection; `getPlaylist` returns one full playlist, including its ordered
  video IDs. Pass those IDs unchanged to `getVideo` for metadata and playback URLs.

These calls require an App Key with access to the video catalog.
Video details, playlist collection/detail, and dedicated video search use
`/v1`. Unified search always uses `/v1/search-unified`, including when `fields`
explicitly includes `videos`.
Unified search returns one unpaginated set of top results.

`getVideos` accepts `organizationIds`, `playlistIds`, `languageRanges`, and
`runtimeRanges` separately or together. Each video must match every filter you
send. For example, `runtimeRanges: ['0-300', '900-']` includes videos under five
minutes or at least fifteen minutes long. `acceptLanguage` defaults to English.
`languageRanges` selects from those preferences in order.

Pass `next_page_token` back as `pageToken` with the same filters and language.
Only `pageSize` (1–99) may change. Continue through short and empty pages until
`next_page_token` is `null`. An HTTP 204 returns an empty page with a null cursor.
Without filters, `total_size` is an upper bound and can include unavailable videos.

Dedicated video search supports `pageSize` from 1 to 99. Repeat the query,
organization filters, and language when passing `nextPageToken` as `pageToken`;
`pageSize` may change. An empty video array can still include a continuation token,
and later pages can contain videos. Stop when `nextPageToken` is `null`, not when
`videos` is empty. Empty string tokens are preserved and must be passed unchanged.
No total result count is returned. Live checks reproduced empty pages with tokens
both through the SDK and with direct HTTP requests. We accept this service behavior;
eventual termination was not verified in the bounded live checks.

Playlist collections use `data` and `next_page_token`. Follow that token until
it is `null`. `pageSize` accepts 1 to 99, or `'*'` when `fields` selects one to
three fields. Omitting `fields` requests full playlists; a selected field set can
omit IDs or video IDs, so include the fields needed for subsequent requests.
Playlist collection HTTP 204 or an empty response body returns an empty collection;
malformed nonempty responses and empty detail responses reject.

`VideosClient` uses camelCase options: `acceptLanguage`, `thumbnailSize`,
`pageSize`, and `pageToken`. API query parameters and collection response keys
retain their wire names, such as `page_size` and `next_page_token`. A null input
cursor requests the first page; an empty string cursor is sent unchanged.

Video detail and dedicated search preserve optional nullable `passage_ids`,
`organization_id`, and `references`, plus singular `passage_id` from earlier
responses. Thumbnail URL strings are preserved whether absolute, relative, or
protocol-relative. `getVideo` accepts `thumbnailSize: 'thumb'`, `'card'`, or
`'full'`. Omitting it removes any existing `size` parameter for the full-size
image; dedicated search also removes that parameter. Other query bytes and
fragments are preserved. Relative URLs remain relative; the SDK does not resolve
them against a base URL.
Queries use the same 100-grapheme validator as other search methods. Optional
query intent/correction fields may be absent or null. Unlike the sibling SDKs,
video search intentionally rejects undocumented HTTP 204 responses.

Playlist requests default to English to avoid the missing-language catalog issue
tracked in YPE-6461, while explicit caller preferences are honored. Video details
keep the runtime language default; dedicated video search defaults to English.

### Display Bible HTML

Use `getPassageDisplay` when you need transformed HTML together with current
attribution and the resources required to apply YouVersion's Bible styles:

```ts
const display = await bibleClient.getPassageDisplay({
  versionId: 3034,
  passageId: 'JHN.3.16',
});

for (const stylesheet of display.stylesheets) {
  console.log(stylesheet.href);
}

console.log(display.html);
console.log(display.attribution.text);
```

The result is declarative. The SDK does not insert the stylesheets or HTML into
your page. On a server, HTML transformation requires the optional `jsdom` peer
dependency.

## Documentation and API Reference
* [developers.youversion.com/sdks/typescript](https://developers.youversion.com/sdks/typescript)

## License

This SDK is licensed under [Apache 2.0](./LICENSE). 

Licensing information for the Bible versions is available 
at the [YouVersion Platform](https://platform.youversion.com/) site.
