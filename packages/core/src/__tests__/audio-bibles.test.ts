import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { ApiClient, getHttpStatus } from '../client';
import { AudioBiblesClient } from '../audio-bibles';
import { YouVersionPlatformConfiguration } from '../YouVersionPlatformConfiguration';
import { getLocalStorage, setStorageItem } from '../web-storage';
import { server } from './setup';

const apiHost = process.env.YVP_API_HOST;
const base = `https://${apiHost}/v1/audio-bibles`;

// Opaque ids carry characters that must be encoded exactly once on the path.
const opaqueId = 'eyJh.b/c+d=';
const encodedId = encodeURIComponent(opaqueId);
const stableId = 'Ab3dE5fG7hJ9kL2mN4pQ6g';

function recording(id: string, title: string) {
  return {
    id,
    stable_id: stableId,
    title,
    dramatized: false,
    has_timings: true,
    copyright: null,
    organization_id: null,
    bible_ids: [111],
    language_tag: 'en',
  };
}

const playableChapter = {
  id: '3',
  passage_id: 'JHN.3',
  duration_ms: 279300,
  playback_sources: [
    { url: 'https://cdn.youversion.com/audio-assets/x/3.m3u8', format: 'hls' },
    { url: 'https://cdn.youversion.com/audio-assets/x/3.mp3?sig=a%2Bb', format: 'mp3' },
  ],
  timings: [
    { passage_id: 'JHN.3.1', start_ms: 0, end_ms: 6640 },
    { passage_id: 'JHN.3.16-17', start_ms: 6640, end_ms: 12000 },
    { passage_id: 'JHN.3.18+JHN.3.20', start_ms: 12000, end_ms: 15000 },
  ],
};

function createClient() {
  return new AudioBiblesClient(
    new ApiClient({ apiHost, appKey: 'test-app', installationId: 'test-installation' }),
  );
}

describe('AudioBiblesClient', () => {
  it('walks pages in server order, keeping bible_id and passing tokens unchanged', async () => {
    const requests: URL[] = [];
    server.use(
      http.get(base, ({ request }) => {
        const url = new URL(request.url);
        requests.push(url);
        if (url.searchParams.get('page_token') === 'tok+/=2') {
          return HttpResponse.json({
            data: [recording('c', 'Third')],
            next_page_token: null,
            total_size: 3,
          });
        }
        return HttpResponse.json({
          data: [recording('b', 'Second'), recording('a', 'First')],
          next_page_token: 'tok+/=2',
          total_size: 3,
        });
      }),
    );
    const client = createClient();

    const first = await client.getAudioBibles({ bible_id: 111, page_size: 2 });
    const second = await client.getAudioBibles({
      bible_id: 111,
      page_size: 2,
      page_token: first.next_page_token,
    });

    expect(first.data.map((r) => r.id)).toEqual(['b', 'a']);
    expect(first).toMatchObject({ next_page_token: 'tok+/=2', total_size: 3 });
    expect(second).toMatchObject({ next_page_token: null, total_size: 3 });
    expect(requests[0]?.search).toBe('?bible_id=111&page_size=2');
    expect(requests[1]?.searchParams.get('bible_id')).toBe('111');
    expect(requests[1]?.searchParams.get('page_token')).toBe('tok+/=2');
  });

  it('sends no query for the first unfiltered page', async () => {
    let search = 'unset';
    server.use(
      http.get(base, ({ request }) => {
        search = new URL(request.url).search;
        return HttpResponse.json({ data: [], next_page_token: null, total_size: 0 });
      }),
    );
    await createClient().getAudioBibles({ page_token: null });
    expect(search).toBe('');
  });

  it('returns an empty final page for HTTP 204', async () => {
    server.use(http.get(base, () => new HttpResponse(null, { status: 204 })));
    await expect(createClient().getAudioBibles({ bible_id: 999999 })).resolves.toEqual({
      data: [],
      next_page_token: null,
    });
  });

  it('keeps stable ids, ordered language ranges and bible_id on every page', async () => {
    const otherId = 'Zx8wV6uT4sR2qP0oN8mL6g';
    const requests: URL[] = [];
    server.use(
      http.get(base, ({ request }) => {
        const url = new URL(request.url);
        requests.push(url);
        return HttpResponse.json({
          data: url.searchParams.has('page_token')
            ? [{ ...recording('b', 'Second'), stable_id: otherId }]
            : [recording(opaqueId, 'First')],
          next_page_token: url.searchParams.has('page_token') ? null : 'tok-2',
          total_size: 2,
        });
      }),
    );
    const client = createClient();
    const options = {
      bible_id: 111,
      language_ranges: [' XX ', 'en_US', 'es'],
      stable_ids: [otherId, stableId],
    };

    const first = await client.getAudioBibles(options);
    const second = await client.getAudioBibles({ ...options, page_token: first.next_page_token });

    expect(first.data[0]).toMatchObject({ id: opaqueId, stable_id: stableId });
    expect(second.data[0]?.stable_id).toBe(otherId);
    for (const url of requests) {
      expect(url.searchParams.getAll('stable_ids[]')).toEqual([otherId, stableId]);
      expect(url.searchParams.getAll('language_ranges[]')).toEqual(['xx', 'en-us', 'es']);
      expect(url.searchParams.get('bible_id')).toBe('111');
    }
    expect(requests[1]?.searchParams.get('page_token')).toBe('tok-2');
  });

  it('rejects invalid options before any request', async () => {
    const client = createClient();
    await expect(client.getAudioBibles({ page_size: 100 })).rejects.toThrow('1 to 99');
    await expect(client.getAudioBibles({ bible_id: 0 })).rejects.toThrow();
    await expect(client.getAudioBibles({ page_token: '' })).rejects.toThrow();
    await expect(client.getAudioBibles({ stable_ids: [] })).rejects.toThrow();
    await expect(client.getAudioBibles({ stable_ids: [opaqueId] })).rejects.toThrow();
    await expect(client.getAudioBibles({ stable_ids: Array(51).fill(stableId) })).rejects.toThrow();
    await expect(client.getAudioBibles({ language_ranges: [] })).rejects.toThrow(
      'at least one language range',
    );
    await expect(client.getAudioBibles({ language_ranges: ['!!'] })).rejects.toThrow(
      'Basic Language Range',
    );
  });

  it('keeps a 400 for a mismatched token distinct from an empty catalog', async () => {
    server.use(http.get(base, () => HttpResponse.json({ message: 'bad token' }, { status: 400 })));
    await expect(
      createClient().getAudioBibles({ bible_id: 1, page_token: 'tok' }).catch(getHttpStatus),
    ).resolves.toBe(400);
  });

  it('throws a contract error for a malformed page', async () => {
    server.use(http.get(base, () => HttpResponse.json({ data: [{ id: 'x' }], total_size: 1 })));
    await expect(createClient().getAudioBibles()).rejects.toThrow(
      'Unexpected audio Bibles API response',
    );

    // Only 204 means an empty catalog; an empty 200 is a broken response.
    server.use(
      http.get(
        base,
        () => new HttpResponse('', { headers: { 'Content-Type': 'application/json' } }),
      ),
    );
    await expect(createClient().getAudioBibles()).rejects.toThrow(
      'Unexpected audio Bibles API response',
    );
  });

  function captureAuthorization() {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${base}/:id`, ({ request }) => {
        seen.push(request.headers.get('Authorization'));
        expect(request.headers.get('X-YVP-App-Key')).toBe('test-app');
        return HttpResponse.json(recording('r', 'Rec'));
      }),
    );
    return seen;
  }

  it('works signed out with the app key and no Authorization header', async () => {
    const seen = captureAuthorization();
    await createClient().getAudioBible('r');
    expect(seen).toEqual([null]);
  });

  it('sends the session token, or an explicit one, for telemetry', async () => {
    const seen = captureAuthorization();
    YouVersionPlatformConfiguration.saveAuthData(
      'session-token',
      null,
      new Date(Date.now() + 60_000),
    );
    try {
      const client = createClient();
      await client.getAudioBible('r');
      await client.getAudioBible('r', 'explicit-token');
      expect(seen).toEqual(['Bearer session-token', 'Bearer explicit-token']);
    } finally {
      YouVersionPlatformConfiguration.saveAuthData(null, null, null);
    }
  });

  it('omits an expired session token instead of failing the read', async () => {
    const seen = captureAuthorization();
    YouVersionPlatformConfiguration.saveAuthData('stale', null, new Date(Date.now() - 1000));
    try {
      await createClient().getAudioBible('r');
      expect(setStorageItem(getLocalStorage(), 'expiryDate', 'not-a-date')).toBe(true);
      await createClient().getAudioBible('r');
      expect(seen).toEqual([null, null]);
    } finally {
      YouVersionPlatformConfiguration.saveAuthData(null, null, null);
    }
  });

  it('encodes the opaque id once and returns metadata, index, books, and chapters', async () => {
    const paths: string[] = [];
    const book = { id: 'JHN', title: 'John', full_title: 'John', canon: 'new_testament' };
    const chapter = { id: '3', passage_id: 'JHN.3', title: '3' };
    server.use(
      http.get(`${base}/*`, ({ request }) => {
        const path = new URL(request.url).pathname;
        paths.push(path);
        if (path.endsWith('/index')) {
          return HttpResponse.json({
            text_direction: 'ltr',
            books: [{ ...book, chapters: [chapter] }],
          });
        }
        if (path.endsWith('/books')) return HttpResponse.json({ data: [book] });
        if (path.endsWith('/books/JHN')) return HttpResponse.json(book);
        if (path.endsWith('/chapters')) return HttpResponse.json({ data: [chapter] });
        return HttpResponse.json(recording(opaqueId, 'Rec'));
      }),
    );
    const client = createClient();

    expect(await client.getAudioBible(opaqueId)).toMatchObject({
      id: opaqueId,
      stable_id: stableId,
    });
    expect((await client.getIndex(opaqueId)).books[0]?.chapters?.[0]?.passage_id).toBe('JHN.3');
    expect(await client.getBooks(opaqueId)).toEqual([book]);
    expect(await client.getBook(opaqueId, 'JHN')).toEqual(book);
    expect(await client.getChapters(opaqueId, 'JHN')).toEqual([chapter]);
    expect(paths).toEqual([
      `/v1/audio-bibles/${encodedId}`,
      `/v1/audio-bibles/${encodedId}/index`,
      `/v1/audio-bibles/${encodedId}/books`,
      `/v1/audio-bibles/${encodedId}/books/JHN`,
      `/v1/audio-bibles/${encodedId}/books/JHN/chapters`,
    ]);
  });

  it('returns an empty index when the recording lists no books', async () => {
    server.use(http.get(`${base}/:id/index`, () => HttpResponse.json({ text_direction: 'ltr' })));
    expect((await createClient().getIndex('r')).books).toEqual([]);
  });

  it('throws on 404 for metadata routes', async () => {
    server.use(
      http.get(`${base}/:id`, () => HttpResponse.json({ message: 'no' }, { status: 404 })),
    );
    await expect(createClient().getAudioBible('gone').catch(getHttpStatus)).resolves.toBe(404);
  });

  it('rejects blank ids before any request', async () => {
    const client = createClient();
    await expect(client.getAudioBible('  ')).rejects.toThrow('Audio Bible ID');
    await expect(client.getChapter('r', 'JHN', '')).rejects.toThrow('Chapter ID');
    await expect(client.getBook('r', 'JOHN')).rejects.toThrow('Book ID');
  });

  const chapterUrl = `${base}/:id/books/:book/chapters/:chapter`;

  it('returns sources as issued and ordered timings with offset zero and combined ids', async () => {
    server.use(http.get(chapterUrl, () => HttpResponse.json(playableChapter)));
    const chapter = await createClient().getChapter(opaqueId, 'JHN', '3');
    expect(chapter).toEqual(playableChapter);
  });

  it('returns null timings when the recording has none', async () => {
    server.use(
      http.get(chapterUrl, () => HttpResponse.json({ ...playableChapter, timings: null })),
    );
    expect((await createClient().getChapter('r', 'JHN', '3'))?.timings).toBeNull();
  });

  it('returns null for an unavailable chapter (404)', async () => {
    server.use(
      http.get(chapterUrl, () => HttpResponse.json({ message: 'not found' }, { status: 404 })),
    );
    await expect(createClient().getChapter('r', 'JHN', '99')).resolves.toBeNull();
  });

  it('keeps server and decode failures distinct from absence', async () => {
    server.use(http.get(chapterUrl, () => new HttpResponse(null, { status: 503 })));
    await expect(createClient().getChapter('r', 'JHN', '3').catch(getHttpStatus)).resolves.toBe(
      503,
    );

    server.use(
      http.get(chapterUrl, () => HttpResponse.json({ ...playableChapter, duration_ms: '279s' })),
    );
    await expect(createClient().getChapter('r', 'JHN', '3')).rejects.toThrow(
      'Unexpected audio Bibles API response',
    );
  });

  it('surfaces a transport failure as an error, not null', async () => {
    server.use(http.get(chapterUrl, () => HttpResponse.error()));
    await expect(createClient().getChapter('r', 'JHN', '3')).rejects.toThrow();
  });
});
