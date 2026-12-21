import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import {
  ApiClient,
  getHttpStatus,
  VideosClient,
  type Video,
  type ContentLibraryVideo,
} from '../index';
import { server } from './setup';

const apiHost = process.env.YVP_API_HOST;

interface ThumbnailFixtures {
  readonly [videoId: string]: string | null;
}

function createVideosClient(): VideosClient {
  return new VideosClient(
    new ApiClient({
      apiHost,
      appKey: 'test-app',
      installationId: 'test-installation',
    }),
  );
}

describe.skipIf(Boolean(process.env.INTEGRATION_TESTS))('VideosClient', () => {
  it('browses the catalog unfiltered, by each filter, and with all filters across pages', async () => {
    const client = createVideosClient();
    const organizationIds = [
      '550e8400-e29b-41d4-a716-446655440000',
      '09d8dc67-6b79-4db8-95fb-b9055258b85b',
    ];
    const playlistIds = [12, 14];
    const languageRanges = ['es-MX', '*'];
    const runtimeRanges = ['0-300', '900-'];
    const filters = { organizationIds, playlistIds, languageRanges, runtimeRanges };
    const acceptLanguage = 'es-MX, en;q=0.8';
    const token = 'next+/=';
    const video = {
      id: 'opaque/id',
      playback_sources: [],
      playback_preview_sources: [],
      thumbnail: { url: '/poster?size=thumb' },
    };
    const requests: { language: string | null; params: Record<string, string[]> }[] = [];
    server.use(
      http.get(`https://${apiHost}/v1/videos`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push({
          language: request.headers.get('Accept-Language'),
          params: Object.fromEntries([...params.keys()].map((key) => [key, params.getAll(key)])),
        });
        if (params.has('page_token')) return new HttpResponse(null, { status: 204 });
        return HttpResponse.json({ data: [video], total_size: 73, next_page_token: token });
      }),
    );

    await client.getVideos();
    await client.getVideos({ organizationIds });
    await client.getVideos({ playlistIds });
    await client.getVideos({ languageRanges });
    await client.getVideos({ runtimeRanges });
    const options = { ...filters, acceptLanguage, pageSize: 99 };
    const page = await client.getVideos(options);
    expect(page).toEqual({
      data: [{ ...video, thumbnail: { url: '/poster' } }],
      total_size: 73,
      next_page_token: token,
    });
    expect(await client.getVideos({ ...options, pageToken: page.next_page_token })).toEqual({
      data: [],
      total_size: 0,
      next_page_token: null,
    });

    const organizations = { 'organization_ids[]': organizationIds };
    const playlists = { 'playlist_ids[]': ['12', '14'] };
    const languages = { 'language_ranges[]': languageRanges };
    const runtimes = { 'runtime_ranges[]': runtimeRanges };
    const all = { ...organizations, ...playlists, ...languages, ...runtimes, page_size: ['99'] };
    expect(requests).toEqual([
      ...[{}, organizations, playlists, languages, runtimes].map((params) => ({
        language: 'en',
        params,
      })),
      { language: acceptLanguage, params: all },
      { language: acceptLanguage, params: { ...all, page_token: [token] } },
    ]);
  });

  it('rejects invalid filters, incomplete video resources and upstream failures', async () => {
    const client = createVideosClient();
    for (const options of [
      { pageSize: 100 },
      { playlistIds: [1.5] },
      { organizationIds: ['publisher'] },
      { languageRanges: ['en-*'] },
      { runtimeRanges: ['-90'] },
    ]) {
      await expect(client.getVideos(options)).rejects.toThrow();
    }
    const path = `https://${apiHost}/v1/videos`;
    server.use(http.get(path, () => HttpResponse.json({ data: [{ id: 'hit' }], total_size: 1 })));
    await expect(client.getVideos()).rejects.toThrow('Unexpected videos API response');
    server.use(http.get(path, () => new HttpResponse(null, { status: 424 })));
    expect(await client.getVideos().catch(getHttpStatus)).toBe(424);
  });

  it('gets a video by opaque id and resolves its thumbnail without changing the playback contract', async () => {
    const videos = createVideosClient();

    server.use(
      http.get(`https://${apiHost}/v1/videos/:videoId`, ({ params, request }) => {
        expect(params.videoId).toBe('video/id');
        expect(request.headers.get('Accept-Language')).toBe('es');
        return HttpResponse.json({
          id: 'video/id',
          title: 'La historia',
          description: null,
          passage_id: 'JHN.3.16',
          passage_ids: ['JHN.3.16', 'ROM.8.28'],
          organization_id: '550e8400-e29b-41d4-a716-446655440000',
          references: ['JHN.3.16', 'ROM.8.28'],
          language_tag: 'es',
          runtime: 90,
          orientation: 'landscape',
          thumbnail: {
            url: 'https://cdn.example/video.jpg?size=thumb&token=a%2Fb#frame',
            width: 1280,
            height: 720,
          },
          playback_sources: [{ url: 'https://cdn.example/video.m3u8', format: 'hls' }],
          playback_preview_sources: [{ url: 'https://cdn.example/preview.mp4', format: 'mp4' }],
          share_url: 'https://www.bible.com/videos/video-id',
          ignored: true,
        });
      }),
    );

    const video = await videos.getVideo('video/id', {
      acceptLanguage: 'es',
      thumbnailSize: 'card',
    });

    expectTypeOf(video).toEqualTypeOf<ContentLibraryVideo>();
    expectTypeOf(video.id).toEqualTypeOf<string>();
    expectTypeOf<Video['id']>().toEqualTypeOf<number>();
    expectTypeOf<Video['references']>().toEqualTypeOf<string[] | null | undefined>();
    expect(video).toEqual({
      id: 'video/id',
      title: 'La historia',
      description: null,
      passage_id: 'JHN.3.16',
      passage_ids: ['JHN.3.16', 'ROM.8.28'],
      organization_id: '550e8400-e29b-41d4-a716-446655440000',
      references: ['JHN.3.16', 'ROM.8.28'],
      language_tag: 'es',
      runtime: 90,
      orientation: 'landscape',
      thumbnail: {
        url: 'https://cdn.example/video.jpg?token=a%2Fb&size=card#frame',
        width: 1280,
        height: 720,
      },
      playback_sources: [{ url: 'https://cdn.example/video.m3u8', format: 'hls' }],
      playback_preview_sources: [{ url: 'https://cdn.example/preview.mp4', format: 'mp4' }],
      share_url: 'https://www.bible.com/videos/video-id',
    });
    expect(video.thumbnail?.url).not.toContain('app_key');
  });

  it('lists localized playlists and resolves a playlist video id unchanged', async () => {
    const videos = createVideosClient();
    const organizationId = '550e8400-e29b-41d4-a716-446655440000';

    server.use(
      http.get(
        `https://${apiHost}/v1/organizations/:organizationId/playlists`,
        ({ params, request }) => {
          expect(params.organizationId).toBe(organizationId);
          const url = new URL(request.url);
          expect(request.headers.get('Accept-Language')).toBe('en');
          expect(url.searchParams.getAll('fields[]')).toEqual(['id', 'videos', 'title']);
          expect(url.searchParams.get('page_size')).toBe('*');
          expect(url.searchParams.get('page_token')).toBe('playlist-page');
          return HttpResponse.json({
            data: [{ id: 3669, title: 'Teaching Clips', videos: ['52186'] }],
            next_page_token: null,
          });
        },
      ),
      http.get(`https://${apiHost}/v1/videos/52186`, ({ request }) => {
        expect(request.headers.get('Accept-Language')).toBe('fr');
        return HttpResponse.json({
          id: '52186',
          playback_sources: [],
          playback_preview_sources: [],
        });
      }),
    );

    const page = await videos.getPlaylists(organizationId, {
      fields: ['id', 'videos', 'title'],
      pageSize: '*',
      pageToken: 'playlist-page',
    });
    const videoId = page.data[0]?.videos?.[0] ?? '';
    const video = await videos.getVideo(videoId, { acceptLanguage: 'fr' });

    expect(page).toEqual({
      data: [{ id: 3669, title: 'Teaching Clips', videos: ['52186'] }],
      next_page_token: null,
    });
    expect(video.id).toBe('52186');
  });

  it('gets a full playlist and maps responses without a representation to an empty page', async () => {
    const videos = createVideosClient();
    const organizationId = '550e8400-e29b-41d4-a716-446655440000';

    server.use(
      http.get(
        `https://${apiHost}/v1/organizations/:organizationId/playlists/:playlistId`,
        ({ params, request }) => {
          expect(params.organizationId).toBe(organizationId);
          expect(params.playlistId).toBe('3669');
          expect(request.headers.get('Accept-Language')).toBe('es');
          return HttpResponse.json({
            id: 3669,
            title: 'Clips de enseñanza',
            description: null,
            type: 'TEACHING_CLIPS',
            total: 1,
            videos: ['52186'],
          });
        },
      ),
      http.get(
        `https://${apiHost}/v1/organizations/:organizationId/playlists`,
        ({ params, request }) => {
          expect(params.organizationId).toBe(organizationId);
          const language = request.headers.get('Accept-Language');
          if (language === 'en') {
            const url = new URL(request.url);
            expect(url.searchParams.has('fields[]')).toBe(false);
            expect(url.searchParams.has('page_token')).toBe(true);
            expect(url.searchParams.get('page_token')).toBe('');
            return HttpResponse.json({
              data: [
                {
                  id: 3669,
                  title: 'Teaching Clips',
                  description: null,
                  type: 'TEACHING_CLIPS',
                  total: 1,
                  videos: ['52186'],
                },
              ],
              next_page_token: '',
            });
          }
          if (language === 'it') return new HttpResponse(null, { status: 200 });
          expect(language).toBe('de');
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );

    await expect(
      videos.getPlaylist(organizationId, 3669, { acceptLanguage: 'es' }),
    ).resolves.toEqual({
      id: 3669,
      title: 'Clips de enseñanza',
      description: null,
      type: 'TEACHING_CLIPS',
      total: 1,
      videos: ['52186'],
    });
    await expect(videos.getPlaylists(organizationId, { pageToken: '' })).resolves.toEqual({
      data: [
        {
          id: 3669,
          title: 'Teaching Clips',
          description: null,
          type: 'TEACHING_CLIPS',
          total: 1,
          videos: ['52186'],
        },
      ],
      next_page_token: '',
    });
    await expect(videos.getPlaylists(organizationId, { acceptLanguage: 'de' })).resolves.toEqual({
      data: [],
      next_page_token: null,
    });
    await expect(videos.getPlaylists(organizationId, { acceptLanguage: 'it' })).resolves.toEqual({
      data: [],
      next_page_token: null,
    });
  });

  it('preserves thumbnail query bytes while selecting every supported rendition', async () => {
    const videos = createVideosClient();
    const thumbnailUrls: ThumbnailFixtures = {
      untouched: 'https://cdn.example/video.jpg?signature=a%20b&flag#frame',
      default: 'https://cdn.example/video.jpg?size=thumb&size=card&token=one#frame',
      thumb: 'https://cdn.example/video.jpg?size=card&signature=a%20b&flag#frame',
      full: 'https://cdn.example/video.jpg?size=thumb&token=one#frame',
      null: null,
    };

    server.use(
      http.get(`https://${apiHost}/v1/videos/:videoId`, ({ params, request }) => {
        expect(request.headers.has('Accept-Language')).toBe(false);
        const videoId = String(params.videoId);
        return HttpResponse.json({
          id: `returned-${videoId}`,
          thumbnail: { url: thumbnailUrls[videoId], width: null, height: null },
          playback_sources: [],
          playback_preview_sources: [],
        });
      }),
    );

    const untouched = await videos.getVideo('untouched');
    const defaultSize = await videos.getVideo('default');
    const thumbnail = await videos.getVideo('thumb', { thumbnailSize: 'thumb' });
    const full = await videos.getVideo('full', { thumbnailSize: 'full' });
    const noThumbnailUrl = await videos.getVideo('null');

    expect(untouched.thumbnail?.url).toBe(
      'https://cdn.example/video.jpg?signature=a%20b&flag#frame',
    );
    expect(defaultSize.thumbnail?.url).toBe('https://cdn.example/video.jpg?token=one#frame');
    expect(thumbnail.thumbnail?.url).toBe(
      'https://cdn.example/video.jpg?signature=a%20b&flag&size=thumb#frame',
    );
    expect(full.thumbnail?.url).toBe('https://cdn.example/video.jpg?token=one&size=full#frame');
    expect(noThumbnailUrl.thumbnail).toEqual({ url: null, width: null, height: null });
  });

  it('decodes absent and null metadata while rejecting missing required video fields', async () => {
    const videos = createVideosClient();
    const required = { id: 'returned-id', playback_sources: [], playback_preview_sources: [] };
    const optional = {
      title: null,
      description: null,
      passage_id: null,
      passage_ids: null,
      organization_id: null,
      references: null,
      language_tag: null,
      runtime: null,
      orientation: null,
      thumbnail: null,
      share_url: null,
    };
    for (const payload of [required, { ...required, ...optional }]) {
      server.use(
        http.get(`https://${apiHost}/v1/videos/:videoId`, () => HttpResponse.json(payload)),
      );
      await expect(videos.getVideo('requested-id')).resolves.toEqual(payload);
    }
    for (const field of ['id', 'playback_sources', 'playback_preview_sources']) {
      for (const payload of [
        Object.fromEntries(Object.entries(required).filter(([name]) => name !== field)),
        { ...required, [field]: null },
      ]) {
        server.use(
          http.get(`https://${apiHost}/v1/videos/:videoId`, () => HttpResponse.json(payload)),
        );
        await expect(videos.getVideo('requested-id')).rejects.toThrow(
          'Unexpected videos API response',
        );
      }
    }
    for (const payload of [
      { ...required, runtime: 1.5 },
      { ...required, playback_sources: [{ url: 'https://cdn.example/video.m3u8' }] },
    ]) {
      server.use(
        http.get(`https://${apiHost}/v1/videos/:videoId`, () => HttpResponse.json(payload)),
      );
      await expect(videos.getVideo('requested-id')).rejects.toThrow(
        'Unexpected videos API response',
      );
    }
  });

  it('treats null playlist cursors as omitted with camelCase options', async () => {
    const videos = createVideosClient();
    const organizationId = '550e8400-e29b-41d4-a716-446655440000';
    const requests: string[] = [];
    server.use(
      http.get(`https://${apiHost}/v1/organizations/:organizationId/playlists`, ({ request }) => {
        const url = new URL(request.url);
        requests.push(request.url);
        expect(url.searchParams.has('page_token')).toBe(false);
        expect(url.searchParams.get('page_size')).toBe('1');
        expect(url.searchParams.getAll('fields[]')).toEqual(['id']);
        expect(request.headers.get('Accept-Language')).toBe('fr');
        return HttpResponse.json({ data: [{ id: 7 }], next_page_token: null });
      }),
    );
    const first = await videos.getPlaylists(organizationId, {
      fields: ['id'],
      pageSize: 1,
      acceptLanguage: 'fr',
    });
    await expect(
      videos.getPlaylists(organizationId, {
        fields: ['id'],
        pageSize: 1,
        pageToken: null,
        acceptLanguage: 'fr',
      }),
    ).resolves.toEqual(first);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toBe(requests[0]);
  });

  it('validates playlist inputs and full detail responses while preserving HTTP status errors', async () => {
    const videos = createVideosClient();
    const organizationId = '550e8400-e29b-41d4-a716-446655440000';
    const fetchSpy = vi.spyOn(global, 'fetch');

    try {
      server.use(
        http.get(
          `https://${apiHost}/v1/organizations/:organizationId/playlists/:playlistId`,
          ({ params }) => {
            expect(params.organizationId).toBe(organizationId);
            return HttpResponse.json({ id: 3669 });
          },
        ),
        http.get(`https://${apiHost}/v1/organizations/:organizationId/playlists`, ({ request }) => {
          const pageToken = new URL(request.url).searchParams.get('page_token');
          if (pageToken === 'null-body') return HttpResponse.json(null);
          if (pageToken === 'forbidden') return new HttpResponse(null, { status: 403 });
          if (pageToken === 'json-string') return HttpResponse.json('');
          return HttpResponse.json({
            data: [
              {
                id: 2_147_483_648,
                title: 'Out of range',
                description: null,
                type: 'TEACHING_CLIPS',
                total: 0,
                videos: [],
              },
            ],
            next_page_token: null,
          });
        }),
        http.get(`https://${apiHost}/v1/videos/missing`, () =>
          HttpResponse.json({ message: 'not found' }, { status: 404 }),
        ),
      );

      await expect(videos.getPlaylists('not-a-uuid')).rejects.toThrow(
        'Organization ID must be a valid UUID',
      );
      await expect(videos.getPlaylists(organizationId, { pageSize: '*' })).rejects.toThrow(
        'pageSize="*" requires 1-3 fields to be specified',
      );
      await expect(
        videos.getPlaylists(organizationId, {
          pageSize: '*',
          fields: ['id', 'title', 'total', 'videos'],
        }),
      ).rejects.toThrow('requires 1-3 fields');
      await expect(videos.getPlaylists(organizationId, { pageSize: 0 })).rejects.toThrow(
        'Page size must be an integer from 1 to 99',
      );
      await expect(videos.getPlaylists(organizationId, { pageSize: 100 })).rejects.toThrow(
        'Page size must be an integer from 1 to 99',
      );
      await expect(videos.getPlaylist(organizationId, 2_147_483_648)).rejects.toThrow(
        'Playlist ID must be a 32-bit integer',
      );
      // @ts-expect-error verifies runtime validation for unsafe JavaScript callers
      await expect(videos.getPlaylists(organizationId, null)).rejects.toMatchObject({
        name: '$ZodError',
      });
      await expect(videos.getVideo('   ')).rejects.toThrow('Video ID must be a non-empty string');
      await expect(videos.getVideo('..')).rejects.toThrow('Video ID must not be a URL dot segment');
      await expect(videos.getVideo('\ud800')).rejects.toThrow(
        'Video ID must contain valid Unicode',
      );
      expect(fetchSpy).not.toHaveBeenCalled();

      await expect(
        videos.getPlaylists(organizationId, { pageToken: 'forbidden' }),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        videos.getPlaylists(organizationId, { pageToken: 'out-of-range' }),
      ).rejects.toThrow('Unexpected playlists API response');
      await expect(videos.getPlaylists(organizationId, { pageToken: 'null-body' })).rejects.toThrow(
        'Unexpected playlists API response',
      );
      await expect(
        videos.getPlaylists(organizationId, { pageToken: 'json-string' }),
      ).rejects.toThrow('Unexpected playlists API response');
      await expect(videos.getPlaylist(organizationId, 3669)).rejects.toThrow(
        'Unexpected playlists API response',
      );
      try {
        await videos.getVideo('missing');
        throw new Error('expected getVideo to reject');
      } catch (error) {
        expect(getHttpStatus(error)).toBe(404);
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
